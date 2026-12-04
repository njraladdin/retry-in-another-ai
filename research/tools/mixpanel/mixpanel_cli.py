#!/usr/bin/env python3
"""
mixpanel_cli.py: fetch Mixpanel's raw export into a local cache, and ask questions of it.

    python mixpanel_cli.py doctor                     # key present, cache fresh, API answering
    python mixpanel_cli.py fetch                      # incremental: last cached day -> today (UTC)
    python mixpanel_cli.py user someone@example.com --since 2026-10-20
    python mixpanel_cli.py timeline someone@example.com --since 2026-10-31 --event "Story*" --event Error
    python mixpanel_cli.py count --event Error --where "error_message~429" --by function_name --since 2026-10-15
    python mixpanel_cli.py events --since 2026-10-01
    python mixpanel_cli.py props "Story Memory Update"

The cache is one deduplicated, time-sorted JSONL file, one event per line as the export API
returns it (default: research/sources/mixpanel/data/raw/events.jsonl). Queries read it with no
network and no credentials. Standard library only. Nothing here knows about MaxMemory: another
project points --file (or MIXPANEL_EVENTS_FILE) at its own cache and MIXPANEL_* at its own keys.

The same file lives in more than one project (copies, for now). `version` prints which one this
is; when one copy changes, copy it over the others.

Configuration, from the environment or a .env next to this file (see .env.example):
  MIXPANEL_SERVICE_ACCOUNT_USERNAME / MIXPANEL_SERVICE_ACCOUNT_SECRET + MIXPANEL_PROJECT_ID
                            service account export auth (preferred; fetch and doctor only)
  MIXPANEL_PROJECT_SECRET   legacy export key fallback (disabled by Mixpanel 2026-12-02)
  MIXPANEL_REGION           US (default), EU or IN
  MIXPANEL_START_DATE       the floor for fetches (default 2026-05-01)
  MIXPANEL_EVENTS_FILE      the cache; a relative path is taken from this file's folder. Ignored in a Claude
                            project thread: there the cache is /mnt/project-files/mixpanel/events.jsonl
                            (default: ../sources/mixpanel/data/raw/events.jsonl)
  MIXPANEL_TIMEZONE_OFFSET_HOURS  the project's timezone, if it is not UTC
  MIXPANEL_REGISTER_FILE    optional: a markdown register of people (```card blocks with
                            `id:` and `uids: [...]`), so WHO can be the register's name for them

Commands
--------
  doctor              the key, the cache's newest event and its age, a live one-event API call
  fetch               pull new events into the cache (fetch -h for its flags)
  events              event names: count, distinct users, first and last seen
  props EVENT         the properties an event carries: how often, and the commonest values
  user WHO            one person: their ids, first/last seen, versions, what they did, errors,
                      and errors tied to nobody that fell while they were active (server-side
                      errors sent without a user id belong to no one's events)
  timeline [WHO]      events in time order; identical consecutive lines collapse to "xN in 15s"
  count --by P[,P]    events grouped by property values, with distinct users per group

Filters (every command)
-----------------------
  --user WHO          one person (positional for user and timeline; leave it out for everyone).
                      WHO is a register id (MIXPANEL_REGISTER_FILE), or an email, $user_id,
                      distinct_id or $device_id, matched exactly, ignoring case. Part of one is
                      accepted when it points at exactly one person (the output says "partial
                      match"); when it fits several, the command stops and lists them. An empty
                      WHO, or one no event carries, is an error, never "everyone".
                      Resolved to every id the person used: their accounts, and the devices
                      those accounts signed in on, whose anonymous events count as theirs too
                      (pre-signup activity). --no-devices keeps to identified events only.
  --since / --until   YYYY-MM-DD or YYYY-MM-DDTHH:MM, UTC; --until is exclusive
  --event NAME        repeatable; * is a wildcard ("Story*")
  --where EXPR        repeatable: prop=value  prop!=value  prop~substring (case-insensitive)
                      prop?  (present)  prop!?  (absent)

Times are printed in UTC, as exported.
"""

import argparse
import base64
import fnmatch
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_FILE = SCRIPT_DIR.parent / 'sources' / 'mixpanel' / 'data' / 'raw' / 'events.jsonl'
VERSION = '2026.12.04'

# Mixpanel plumbing and device fingerprinting: noise when reading what someone did.
NOISE_PROPS = {
    'time', 'distinct_id', '$insert_id', '$device_id', '$user_id', '$lib_version', 'mp_lib',
    'mp_sent_by_lib_version', '$mp_api_endpoint', '$mp_api_timestamp_ms', 'mp_processing_time_ms',
    '$mp_event_size', '$mp_actor_type', '$is_reshuffled', '$preshuffle_distinct_id', '$import',
    '$city', '$region', '$country_code', 'mp_country_code', '$geo_source', 'ip',
    '$browser', '$browser_version', '$os', '$screen_height', '$screen_width', '$mp_raw_user_agent',
    '$current_url', '$initial_referrer', '$initial_referring_domain', '$referrer', '$referring_domain',
    '$search_engine', 'timestamp', 'platform', 'error_stack',
}
# Properties that usually say which build sent an event; the first one present wins.
VERSION_PROPS = ('extension_version', '$app_version_string', 'app_version', 'version', '$app_release')


# ---------------------------------------------------------------------------
# Reading
# ---------------------------------------------------------------------------

def event_seconds(event):
    t = event.get('properties', {}).get('time', 0)
    try:
        t = float(t)
    except (TypeError, ValueError):
        return 0.0
    return t / 1000.0 if t > 1e12 else t


def fmt_time(seconds, with_date=True):
    dt = datetime.fromtimestamp(seconds, tz=timezone.utc)
    return dt.strftime('%Y-%m-%d %H:%M:%S' if with_date else '%H:%M:%S')


def parse_when(text):
    if not text:
        return None
    for pattern in ('%Y-%m-%dT%H:%M:%S', '%Y-%m-%dT%H:%M', '%Y-%m-%d %H:%M', '%Y-%m-%d'):
        try:
            return datetime.strptime(text, pattern).replace(tzinfo=timezone.utc).timestamp()
        except ValueError:
            continue
    raise SystemExit(f'[ERROR] Cannot read date {text!r}; use YYYY-MM-DD or YYYY-MM-DDTHH:MM')


def scan(path, needles=None, ignore_case=False):
    """Parsed events from the cache; with `needles`, only lines containing one of them."""
    needles = [n for n in (needles or []) if n]
    if ignore_case:
        needles = sorted({n.lower() for n in needles})
    with open(path, encoding='utf-8') as f:
        for line in f:
            if needles and not any(n in (line.lower() if ignore_case else line) for n in needles):
                continue
            line = line.strip()
            if line:
                try:
                    yield json.loads(line)
                except json.JSONDecodeError:
                    continue


def person_key(props):
    """One key per person: the identified user if known, else the distinct id."""
    return props.get('$user_id') or props.get('distinct_id')


# ---------------------------------------------------------------------------
# Who
# ---------------------------------------------------------------------------

# Until 2026-11-08 a person was any event where WHO was a substring of any property value:
# `user gmail.com` merged 170 accounts into one "person", `user joan` four, and an empty WHO
# filtered nothing, so a failed `$(grep …)` printed everyone's timeline as one player's. Now WHO
# is matched exactly against identity properties only; part of an id or email is still accepted
# when it points at exactly one person, and refused with the candidates listed when it doesn't.
EMAIL_PROPS = ('$email', 'email')


def identities(props):
    """The identity values an event carries: user id, distinct id (bare too), device id, emails."""
    out = []
    for k in ('$user_id', 'distinct_id', '$device_id') + EMAIL_PROPS:
        v = props.get(k)
        if isinstance(v, str) and v:
            out.append(v)
            if v.startswith('$device:'):
                out.append(v[len('$device:'):])
    return out


def account_of(props):
    """The signed-in account an event belongs to, or None for an anonymous device's event."""
    uid = props.get('$user_id')
    if uid:
        return uid
    d = props.get('distinct_id')
    return d if d and not str(d).startswith('$device:') else None


def device_of(props):
    d = props.get('$device_id') or str(props.get('distinct_id') or '').replace('$device:', '')
    return d or None


def register_ids():
    """The project's own names for people, when MIXPANEL_REGISTER_FILE points at a register.

    The register is markdown with ```card blocks holding `id: NAME` and `uids: [a, b]` (YAML, read
    here with a regex so this file stays standard library only). {name lowercased: (name, uids)}."""
    name = os.environ.get('MIXPANEL_REGISTER_FILE')
    if not name:
        return {}
    path = Path(name) if Path(name).is_absolute() else SCRIPT_DIR / name
    if not path.exists():
        raise SystemExit(f'[ERROR] MIXPANEL_REGISTER_FILE points at {path}, which does not exist.')
    out = {}
    for block in re.findall(r'```card\n(.*?)\n```', path.read_text(encoding='utf-8'), re.S):
        cid = re.search(r'^id:\s*["\']?([^"\'\s#]+)', block, re.M)
        uids = re.search(r'^uids:\s*\[(.*?)\]', block, re.M)
        if cid and uids:
            ids = [u.strip().strip('"\'') for u in uids.group(1).split(',') if u.strip()]
            out[cid.group(1).lower()] = (cid.group(1), ids)
    return out


def find_people(path, who):
    """Who `who` names in the cache: (exact, partial), each {account or ('device', id): info}.

    An account's info: {'emails': set, 'events': n, 'last': seconds}. A guest (a device nobody
    signed in on) is keyed ('device', id)."""
    who_l = who.lower()
    exact, partial = {}, {}
    for event in scan(path, [who, who_l, who.upper()], ignore_case=True):
        p = event.get('properties', {})
        values = [v.lower() for v in identities(p)]
        if who_l in values:
            bucket = exact
        elif any(who_l in v for v in values):
            bucket = partial
        else:
            continue  # WHO is in a story title, an error message…: not this person
        key = account_of(p) or ('device', device_of(p))
        info = bucket.setdefault(key, {'emails': set(), 'devices': set(), 'events': 0, 'last': 0})
        info['events'] += 1
        info['last'] = max(info['last'], event_seconds(event))
        info['emails'].update(p[k] for k in EMAIL_PROPS if isinstance(p.get(k), str))
        if device_of(p):
            info['devices'].add(device_of(p))
    # A device's anonymous events, when the device also signed in as one of these accounts, are
    # that account's (pre-signup activity), not a second person.
    for bucket in (exact, partial):
        signed_in = set().union(*(v['devices'] for k, v in bucket.items() if not isinstance(k, tuple)))
        for k in [k for k in bucket if isinstance(k, tuple) and k[1] in signed_in]:
            del bucket[k]
    return exact, partial


def describe_candidates(people, labels):
    rows = []
    for key, info in sorted(people.items(), key=lambda kv: -kv[1]['last']):
        ident = f'guest device {key[1]}' if isinstance(key, tuple) else key
        rows.append((labels.get(ident if not isinstance(key, tuple) else key[1], ''), ident,
                     ', '.join(sorted(info['emails'])) or '-', info['events'], fmt_time(info['last'])[:10]))
    return rows


def resolve_user(path, who, use_devices=True):
    """Every id the person `who` names used: {'users', 'devices', 'emails', 'how'}.

    WHO is, in order: a register id (MIXPANEL_REGISTER_FILE), an exact email / user id / distinct id /
    device id (case-insensitive), or part of one of those when it points at exactly one person.
    Anything else stops with an error: nobody, or the people it could mean."""
    who = (who or '').strip()
    if not who:
        raise SystemExit('[ERROR] The person is empty. Pass an email, a user id, a device id or a register id; '
                         'leave the argument out for everyone.')
    register = register_ids()
    labels = {u: name for name, uids in register.values() for u in uids}
    users, devices, emails = set(), set(), set()

    if who.lower() in register:
        name, uids = register[who.lower()]
        how = f'register id {name}'
        for u in uids:
            exact, _ = find_people(path, u)
            for key, info in exact.items():
                emails |= info['emails']
                (devices.add(key[1]) if isinstance(key, tuple) else users.add(key))
            if not exact:
                users.add(u)  # a carded uid with no events yet: still theirs
    else:
        exact, partial = find_people(path, who)
        people = exact or partial
        if not people:
            raise SystemExit(f'[ERROR] No event in {path} carries {who!r} as an email or id. '
                             f'Check the spelling, or run `fetch` if they are new.')
        if exact:
            # An exact email or device id can name several accounts (one person who signed up twice,
            # or a shared computer). Keep them together, but say so.
            how = 'exact match'
            chosen = people
        elif len(people) == 1:
            how = 'partial match: the only person whose email or id contains it'
            chosen = people
        else:
            rows = describe_candidates(people, labels)
            print(f'[ERROR] {who!r} is part of the email or id of {len(rows)} people. Pass one of these:',
                  file=sys.stderr)
            table(rows[:40], ['register', 'id', 'emails', 'matching events', 'last'], out=sys.stderr)
            if len(rows) > 40:
                print(f'  … and {len(rows) - 40} more', file=sys.stderr)
            raise SystemExit(1)
        for key, info in chosen.items():
            emails |= info['emails']
            (devices.add(key[1]) if isinstance(key, tuple) else users.add(key))
        if len(users) > 1:
            how += f'; {len(users)} accounts'
    guests = set(devices)  # devices asked for directly: the identity itself, kept even with --no-devices
    # Devices those accounts signed in on: their anonymous events are the person's too.
    if use_devices and users:
        for event in scan(path, list(users)):
            p = event.get('properties', {})
            if p.get('$user_id') in users or p.get('distinct_id') in users:
                emails.update(p[k] for k in EMAIL_PROPS if isinstance(p.get(k), str))
                if p.get('$device_id'):
                    devices.add(p['$device_id'])
    if not use_devices:
        devices = guests
    label = next((labels[u] for u in users | devices if u in labels), None)
    return {'users': users, 'devices': devices, 'emails': emails, 'how': how, 'register': label}


def belongs(props, ids):
    if props.get('$user_id') in ids['users'] or props.get('distinct_id') in ids['users']:
        return True
    if not ids['devices']:
        return False
    # An anonymous event from one of their devices (not one another account identified).
    return not props.get('$user_id') and (
        props.get('$device_id') in ids['devices']
        or str(props.get('distinct_id', '')).replace('$device:', '') in ids['devices'])


# ---------------------------------------------------------------------------
# Filters
# ---------------------------------------------------------------------------

def parse_where(expr):
    for op in ('!=', '!?', '=', '~', '?'):
        if op in expr:
            prop, _, value = expr.partition(op)
            if op in ('?', '!?') and value:
                continue
            return prop.strip(), op, value
    raise SystemExit(f'[ERROR] Cannot read --where {expr!r}; use prop=value, prop!=value, prop~text, prop? or prop!?')


def matches_where(props, clauses):
    for prop, op, value in clauses:
        present = prop in props and props[prop] is not None
        actual = '' if not present else (props[prop] if isinstance(props[prop], str) else json.dumps(props[prop]))
        if op == '?' and not present:
            return False
        if op == '!?' and present:
            return False
        if op == '=' and actual != value:
            return False
        if op == '!=' and actual == value:
            return False
        if op == '~' and value.lower() not in actual.lower():
            return False
    return True


def selected(args):
    """The events every command works on, after --user, dates, --event and --where."""
    path = args.file
    if not Path(path).exists():
        raise SystemExit(f'[ERROR] No Mixpanel cache at {path}. Run `mixpanel_cli.py fetch` first, or pass --file.')
    since, until = parse_when(args.since), parse_when(args.until)
    patterns = args.event or []
    where = [parse_where(w) for w in (args.where or [])]
    ids = None
    needles = None
    # Leaving the person out means everyone; giving one that is empty or blank (a failed
    # `$(grep …)`) is an error in resolve_user, never "everyone".
    who = getattr(args, 'who', None)
    if who is not None and args.user is not None:
        raise SystemExit('[ERROR] Give the person once: as the argument or as --user, not both.')
    who = args.user if who is None else who
    if who is not None:
        ids = resolve_user(path, who, use_devices=not args.no_devices)
        needles = list(ids['users'] | ids['devices'])
    elif patterns and not any('*' in p or '?' in p for p in patterns):
        needles = [f'"event": "{p}"' for p in patterns] + [f'"event":"{p}"' for p in patterns]

    events = []
    for event in scan(path, needles):
        p = event.get('properties', {})
        t = event_seconds(event)
        if since and t < since:
            continue
        if until and t >= until:
            continue
        if patterns and not any(fnmatch.fnmatchcase(event.get('event', ''), pat) for pat in patterns):
            continue
        if ids and not belongs(p, ids):
            continue
        if where and not matches_where(p, where):
            continue
        events.append(event)
    events.sort(key=event_seconds)
    return events, ids


# ---------------------------------------------------------------------------
# Fetching (the only part that talks to the API)
# ---------------------------------------------------------------------------
#
# Dates are days in the Mixpanel project's timezone, which for MaxMemory is UTC (event times
# match the backend's UTC logs to the second); MIXPANEL_TIMEZONE_OFFSET_HOURS covers a project
# set to another one. Until 2026-11-02 "today" came from the local clock: between local and UTC
# midnight that asked for a day Mixpanel had not reached, the whole window answered 400, and the
# cache silently stopped at the last good fetch. A failed window is now reported as FAILED with
# the cache's newest event, and the command exits 1.
#
# The export has no cursor, so an incremental fetch refetches the last cached day whole (late
# arrivals land) and dedupes on $insert_id + event + distinct_id + time.

REGION_HOSTS = {
    'US': 'https://data.mixpanel.com',
    'EU': 'https://data-eu.mixpanel.com',
    'IN': 'https://data-in.mixpanel.com',
}
# Days per request: small windows keep a failed request cheap to retry and memory flat.
BATCH_DAYS = 7


def load_env():
    """KEY=value lines from a .env next to this file, without overriding the environment."""
    path = SCRIPT_DIR / '.env'
    if not path.exists():
        return
    for line in path.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, _, value = line.partition('=')
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


# A Claude project thread runs in a fresh container, so a cache in the repo dies with it. The project's shared folder
# outlives its threads: when it's there, the cache lives in it, whatever MIXPANEL_EVENTS_FILE says (--file still wins).
PROJECT_FILES_CACHE = Path('/mnt/project-files/mixpanel/events.jsonl')


def events_file():
    """The cache path: the project's shared folder when there is one, else MIXPANEL_EVENTS_FILE (relative to this
    folder), else the default."""
    if PROJECT_FILES_CACHE.parent.parent.is_dir():
        return str(PROJECT_FILES_CACHE)
    configured = os.getenv('MIXPANEL_EVENTS_FILE')
    if not configured:
        return str(DEFAULT_FILE)
    path = Path(configured)
    return str(path if path.is_absolute() else (SCRIPT_DIR / path).resolve())


def project_today():
    offset = float(os.getenv('MIXPANEL_TIMEZONE_OFFSET_HOURS', '0'))
    return datetime.now(timezone.utc) + timedelta(hours=offset)


def date_chunks(from_date, to_date, chunk_days=BATCH_DAYS):
    """Split an inclusive YYYY-MM-DD range into windows of at most chunk_days."""
    start = datetime.strptime(from_date, '%Y-%m-%d')
    end = datetime.strptime(to_date, '%Y-%m-%d')
    chunks = []
    while start <= end:
        stop = min(start + timedelta(days=chunk_days - 1), end)
        chunks.append((start.strftime('%Y-%m-%d'), stop.strftime('%Y-%m-%d')))
        start = stop + timedelta(days=1)
    return chunks


def dedupe_key(event):
    """$insert_id is Mixpanel's own dedupe field; the rest covers events without one."""
    props = event.get('properties', {})
    return (props.get('$insert_id'), event.get('event'), props.get('distinct_id'), props.get('time'))


def export_auth():
    """Export API credentials: service account (preferred) or legacy project secret.
    Returns (kind, basic_auth_b64, project_id_or_None) or (None, None, None) when missing.
    """
    sa_user = os.getenv('MIXPANEL_SERVICE_ACCOUNT_USERNAME')
    sa_secret = os.getenv('MIXPANEL_SERVICE_ACCOUNT_SECRET')
    project_id = os.getenv('MIXPANEL_PROJECT_ID')
    if sa_user and sa_secret:
        if not project_id:
            raise SystemExit('[ERROR] MIXPANEL_PROJECT_ID is required when using a Mixpanel service account.')
        return ('service_account', base64.b64encode(f'{sa_user}:{sa_secret}'.encode()).decode(), project_id)
    secret = os.getenv('MIXPANEL_PROJECT_SECRET')
    if secret:
        return ('project_secret', base64.b64encode(f'{secret}:'.encode()).decode(), None)
    return (None, None, None)


def export_request(from_date, to_date, event_names=None, where=None, limit=None):
    """Events in an inclusive date window, or None when the request failed (printed)."""
    kind, auth, project_id = export_auth()
    if not auth:
        raise SystemExit(f'[ERROR] Mixpanel credentials missing. Copy .env.example to {SCRIPT_DIR / ".env"} and fill them in.')
    region = os.getenv('MIXPANEL_REGION', 'US')
    host = REGION_HOSTS.get(region.upper())
    if not host:
        raise SystemExit(f'[ERROR] Unknown MIXPANEL_REGION {region!r} (expected US, EU or IN)')
    params = {'from_date': from_date, 'to_date': to_date}
    if project_id:
        # Service-account auth is org-scoped and requires project_id; legacy project-secret auth forbids it.
        params['project_id'] = project_id
    if event_names:
        params['event'] = json.dumps(event_names)
    if where:
        params['where'] = where
    if limit:
        params['limit'] = min(limit, 100000)
    request = urllib.request.Request(f'{host}/api/2.0/export?{urllib.parse.urlencode(params)}',
                                     headers={'accept': 'text/plain', 'authorization': f'Basic {auth}'})
    print(f'  {from_date} -> {to_date} ... ', end='', flush=True)
    try:
        response = urllib.request.urlopen(request, timeout=300)
    except urllib.error.HTTPError as e:
        # The body says what was wrong, e.g. "to_date cannot be later than today".
        print(f'FAILED: HTTP {e.code} {e.read().decode("utf-8", "replace")[:300]}')
        return None
    except (urllib.error.URLError, TimeoutError) as e:
        print(f'FAILED: {e}')
        return None
    events, bad_lines = [], 0
    with response:
        for raw in response:
            line = raw.decode('utf-8', 'replace').strip()
            if not line:
                continue
            try:
                events.append(json.loads(line))
            except json.JSONDecodeError:
                bad_lines += 1
    print(f'{len(events)} events' + (f' ({bad_lines} unparseable lines)' if bad_lines else ''))
    return events


def write_cache(path, events):
    """Write atomically: a half-written cache after a crash is worse than a stale one."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.jsonl.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        for event in events:
            f.write(json.dumps(event, ensure_ascii=False) + '\n')
    tmp.replace(path)


def newest_cached(path):
    """The newest event time in a time-sorted cache, read from its tail."""
    newest = 0.0
    with open(path, 'rb') as f:
        f.seek(0, os.SEEK_END)
        f.seek(max(0, f.tell() - 200000))
        for line in f.read().splitlines()[1:]:
            try:
                newest = max(newest, event_seconds(json.loads(line)))
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue
    return newest


def freshness(newest, today):
    if not newest:
        return 'cache is empty'
    age = max(0, today.timestamp() - newest)
    ago = f'{age / 60:.0f} min' if age < 3600 else f'{age / 3600:.1f} h' if age < 86400 else f'{age / 86400:.1f} days'
    return f'newest event {fmt_time(newest)[:16]} UTC, {ago} ago'


def cmd_fetch(args):
    load_env()
    kind, auth, _ = export_auth()
    if not auth:
        raise SystemExit(f'[ERROR] Mixpanel credentials missing. Copy .env.example to {SCRIPT_DIR / ".env"} and fill them in.')
    start_floor = os.getenv('MIXPANEL_START_DATE', '2026-05-01')
    today = project_today()
    existing = [] if args.full or not Path(args.file).exists() else list(scan(args.file))
    print(f'[OK] Cache holds {len(existing)} events ({args.file})')
    to_date = args.to_date or today.strftime('%Y-%m-%d')
    if args.from_date:
        from_date = args.from_date
    elif args.days:
        from_date = (today - timedelta(days=args.days)).strftime('%Y-%m-%d')
    else:
        newest = max((event_seconds(e) for e in existing), default=0)
        from_date = datetime.fromtimestamp(newest, timezone.utc).strftime('%Y-%m-%d') if newest else start_floor
    if from_date < start_floor and not args.from_date:
        from_date = start_floor
    if from_date > to_date:
        print(f'[OK] Cache is already current through {from_date}; nothing to fetch.')
        return

    chunks = date_chunks(from_date, to_date)
    print(f'\nFetching {from_date} -> {to_date} in {len(chunks)} request(s)')
    fetched, failures = [], 0
    for chunk_from, chunk_to in chunks:
        events = export_request(chunk_from, chunk_to, args.events, args.where, args.limit)
        if events is None:
            failures += 1
        else:
            fetched.extend(events)

    merged, seen = [], set()
    for event in existing + fetched:
        key = dedupe_key(event)
        if key not in seen:
            seen.add(key)
            merged.append(event)
    merged.sort(key=event_seconds)
    write_cache(args.file, merged)
    newest = event_seconds(merged[-1]) if merged else 0
    if failures:
        print(f'[FAILED] {failures} of {len(chunks)} request window(s) failed: the cache is NOT current.')
        print(f'         {freshness(newest, today)}. Anything after that is missing. Rerun to fill the gap.')
        sys.exit(1)
    print(f'[OK] {len(fetched)} fetched, {len(merged) - len(existing)} new, {len(merged)} total; {freshness(newest, today)}')


def cmd_doctor(args):
    load_env()
    problems = 0
    kind, auth, project_id = export_auth()
    key_desc = (f'service account ({os.getenv("MIXPANEL_SERVICE_ACCOUNT_USERNAME")}), project {project_id}'
                if kind == 'service_account'
                else 'MIXPANEL_PROJECT_SECRET set (legacy)' if kind == 'project_secret'
                else 'MISSING: copy .env.example to .env')
    print(f'  key    {key_desc}, region {os.getenv("MIXPANEL_REGION", "US")}')
    problems += not auth
    today = project_today()
    if Path(args.file).exists():
        newest = newest_cached(args.file)
        stale = not newest or today.timestamp() - newest > 3600
        print(f'  cache  {freshness(newest, today)}{"  <- run fetch" if stale else ""}')
    else:
        print(f'  cache  none at {args.file}  <- run fetch')
        problems += 1
    if auth:
        print('  api    ', end='')
        day = today.strftime('%Y-%m-%d')
        problems += export_request(day, day, limit=1) is None
    print('\n[OK] ready' if not problems else f'\n[FAILED] {problems} problem(s)')
    if problems:
        sys.exit(1)

# ---------------------------------------------------------------------------
# Output helpers
# ---------------------------------------------------------------------------

def short(value, width):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    text = ' '.join(text.split())
    return text if width <= 0 or len(text) <= width else text[:width - 1] + '…'


def table(rows, headers, out=None):
    out = out or sys.stdout
    if not rows:
        print('  (nothing)', file=out)
        return
    widths = [max(len(str(h)), *(len(str(r[i])) for r in rows)) for i, h in enumerate(headers)]
    print('  ' + '  '.join(str(h).ljust(w) for h, w in zip(headers, widths)).rstrip(), file=out)
    for r in rows:
        print('  ' + '  '.join((str(c).rjust(w) if isinstance(c, (int, float)) else str(c).ljust(w))
                               for c, w in zip(r, widths)).rstrip(), file=out)


def version_of(props):
    for k in VERSION_PROPS:
        if props.get(k):
            return str(props[k])
    return None


def is_problem(event):
    """An error event by name, or any event whose outcome says it failed."""
    if any(w in event.get('event', '').lower() for w in ('error', 'fail', 'exceeded')):
        return True
    p = event.get('properties', {})
    return str(p.get('outcome', '')).lower() in ('failed', 'error') or p.get('ok') is False


def describe_props(props, keys, width):
    shown = {k: props[k] for k in keys if k in props} if keys else \
        {k: v for k, v in props.items() if k not in NOISE_PROPS and v not in (None, '', [], {})}
    return '  '.join(f'{k}={short(v, width)}' for k, v in shown.items())


def span(seconds):
    seconds = int(round(seconds))
    if seconds < 60:
        return f'{seconds}s'
    if seconds < 3600:
        return f'{seconds // 60}m{seconds % 60:02d}s'
    return f'{seconds // 3600}h{(seconds % 3600) // 60:02d}m'


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------

def cmd_events(args):
    events, _ = selected(args)
    stats = defaultdict(lambda: {'n': 0, 'people': set(), 'first': None, 'last': None})
    for e in events:
        s = stats[e.get('event', '?')]
        t = event_seconds(e)
        s['n'] += 1
        s['people'].add(person_key(e['properties']))
        s['first'] = t if s['first'] is None else min(s['first'], t)
        s['last'] = t if s['last'] is None else max(s['last'], t)
    ranked = sorted(stats.items(), key=lambda kv: -kv[1]['n'])[:args.top or None]
    rows = [(s['n'], len(s['people']), fmt_time(s['first'])[:10], fmt_time(s['last'])[:10], name)
            for name, s in ranked]
    print(f'{len(events)} events, {len(stats)} event names')
    table(rows, ['count', 'people', 'first', 'last', 'event'])


def cmd_props(args):
    args.event = [args.name]
    events, _ = selected(args)
    seen, values = Counter(), defaultdict(Counter)
    for e in events:
        for k, v in e['properties'].items():
            seen[k] += 1
            values[k][short(v, 50)] += 1
    print(f'{len(events)} "{args.name}" events')
    rows = []
    for k, n in sorted(seen.items(), key=lambda kv: (kv[0] in NOISE_PROPS, -kv[1], kv[0])):
        if k in NOISE_PROPS and not args.all:
            continue
        top = ', '.join(f'{v} ({c})' for v, c in values[k].most_common(3))
        rows.append((f'{100 * n / max(1, len(events)):.0f}%', len(values[k]), k, short(top, 110)))
    table(rows, ['present', 'distinct', 'property', 'commonest values'])
    if not args.all:
        print('  (Mixpanel plumbing hidden; --all shows it)')


def cmd_user(args):
    events, ids = selected(args)
    print(f'{args.who}' + (f'  (register: {ids["register"]})' if ids.get('register') else ''))
    print(f'  matched  : {ids["how"]}')
    print(f'  user ids : {", ".join(sorted(ids["users"])) or "- (a guest: no account)"}')
    if ids['emails']:
        print(f'  emails   : {", ".join(sorted(ids["emails"]))}')
    if ids['devices']:
        print(f'  devices  : {len(ids["devices"])}')
    if not events:
        print('  no events in this window')
        return
    print(f'  events   : {len(events)}, {fmt_time(event_seconds(events[0]))} -> {fmt_time(event_seconds(events[-1]))}')
    versions = Counter(version_of(e['properties']) for e in events)
    versions.pop(None, None)
    if versions:
        print(f'  versions : {", ".join(f"{v} ({n})" for v, n in versions.most_common())}')

    days = Counter(fmt_time(event_seconds(e))[:10] for e in events)
    print('\nActive days (events per day)')
    print('  ' + '  '.join(f'{d[5:]}:{n}' for d, n in sorted(days.items())))

    print('\nWhat they did')
    table([(n, name) for name, n in Counter(e['event'] for e in events).most_common(args.top)], ['count', 'event'])

    problems = [e for e in events if is_problem(e)]
    if problems:
        print('\nErrors and failures (by event, then the first property that says why)')
        why = Counter()
        for e in problems:
            p = e['properties']
            reason = next((p[k] for k in ('function_name', 'reason', 'code', 'error_type') if p.get(k)), '')
            message = next((p[k] for k in ('error_message', 'message', 'error', 'reason') if p.get(k)), '')
            why[(e['event'], short(reason, 50), short(message, 70))] += 1
        table([(n, *k) for k, n in why.most_common(args.top)], ['count', 'event', 'where', 'message'])

    orphans = orphan_problems(args.file, event_seconds(events[0]), event_seconds(events[-1]))
    if orphans:
        print(f'\nErrors tied to nobody while they were active (+{ORPHAN_PAD_MIN} min): could be theirs')
        why = defaultdict(list)
        for e in orphans:
            p = e['properties']
            reason = next((p[k] for k in ('function_name', 'reason', 'code', 'error_type') if p.get(k)), '')
            message = next((p[k] for k in ('error_message', 'message', 'error', 'reason') if p.get(k)), '')
            why[(e['event'], short(reason, 50), short(message, 70))].append(event_seconds(e))
        table([(len(ts), fmt_time(min(ts))[:16], *k) for k, ts in why.items()],
              ['count', 'first', 'event', 'where', 'message'])


# A server-side error sent without a user id lands under a random distinct id and no device, so
# no person's events include it. On 2026-11-01 the webhook crashed four times on a player's payment
# and none of it showed under him. Few events carry no identity at all, so listing the ones that
# fall in someone's active window costs little noise.
ORPHAN_PAD_MIN = 15


def orphan_problems(path, first, last):
    """Problem events with neither $user_id nor $device_id, between first and last + the pad."""
    until = last + ORPHAN_PAD_MIN * 60
    found = []
    for event in scan(path):
        p = event.get('properties', {})
        if p.get('$user_id') or p.get('$device_id') or not is_problem(event):
            continue
        if first <= event_seconds(event) <= until:
            found.append(event)
    return sorted(found, key=event_seconds)


def cmd_timeline(args):
    events, _ = selected(args)
    keys = [k.strip() for k in args.props.split(',')] if args.props else None
    lines = []  # [first_seconds, last_seconds, count, text]
    for e in events:
        t = event_seconds(e)
        text = f'{e.get("event", "?")}  {describe_props(e["properties"], keys, args.width)}'.rstrip()
        if args.collapse and lines and lines[-1][3] == text and t - lines[-1][1] <= args.collapse_gap:
            lines[-1][1] = t
            lines[-1][2] += 1
        else:
            lines.append([t, t, 1, text])
    shown = lines[-args.limit:] if args.limit else lines
    if len(shown) < len(lines):
        print(f'  ... {len(lines) - len(shown)} earlier lines (raise --limit)')
    for first, last, n, text in shown:
        burst = f'  x{n} in {span(last - first)}' if n > 1 else ''
        print(f'{fmt_time(first)}  {text}{burst}')
    print(f'\n{len(events)} events in {len(lines)} lines')


def cmd_count(args):
    events, _ = selected(args)
    by = [k.strip() for k in args.by.split(',')] if args.by else ['event']
    groups = defaultdict(lambda: {'n': 0, 'people': set(), 'last': 0})
    for e in events:
        p = dict(e['properties'], event=e.get('event'))
        if args.by_day:
            p['day'] = fmt_time(event_seconds(e))[:10]
        key = tuple(short(p.get(k, ''), args.width) for k in (['day'] if args.by_day else []) + by)
        g = groups[key]
        g['n'] += 1
        g['people'].add(person_key(e['properties']))
        g['last'] = max(g['last'], event_seconds(e))
    ordered = sorted(groups.items(), key=(lambda kv: kv[0]) if args.by_day else (lambda kv: -kv[1]['n']))
    rows = [(g['n'], len(g['people']), fmt_time(g['last'])[:16], *key) for key, g in ordered[:args.top or None]]
    print(f'{len(events)} events in {len(groups)} groups')
    table(rows, ['count', 'people', 'last', *(['day'] if args.by_day else []), *by])


# ---------------------------------------------------------------------------

def main():
    load_env()  # before the defaults below read MIXPANEL_EVENTS_FILE
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except AttributeError:
        pass

    common = argparse.ArgumentParser(add_help=False)
    common.add_argument('--file', default=events_file(),
                        help='the cached export (default: research/sources/mixpanel/data/raw/events.jsonl)')
    common.add_argument('--user', help='only this person (email or any id)')
    common.add_argument('--no-devices', action='store_true', help='with a person: identified events only')
    common.add_argument('--since', help='YYYY-MM-DD[THH:MM], UTC, inclusive')
    common.add_argument('--until', help='YYYY-MM-DD[THH:MM], UTC, exclusive')
    common.add_argument('--event', action='append', help='event name, * wildcard; repeatable')
    common.add_argument('--where', action='append', help='prop=v  prop!=v  prop~text  prop?  prop!?; repeatable')
    common.add_argument('--width', type=int, default=90, help='truncate values to this many characters (0: never)')
    common.add_argument('--top', type=int, default=40, help='rows to show in ranked tables (0: all)')

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)

    sub.add_parser('version', help='which copy of this tool this is').set_defaults(
        run=lambda args: print(f'mixpanel_cli.py {VERSION}  ({Path(__file__).resolve()})'))

    p = sub.add_parser('doctor', help='key, cache freshness, a live API call')
    p.add_argument('--file', default=events_file())
    p.set_defaults(run=cmd_doctor)

    p = sub.add_parser('fetch', help='pull new events into the cache',
                       description='Incremental by default: refetches the last cached day, then up to today (project timezone).')
    p.add_argument('--file', default=events_file())
    p.add_argument('--from-date', help='YYYY-MM-DD, inclusive (default: the last cached day)')
    p.add_argument('--to-date', help='YYYY-MM-DD, inclusive (default: today in the project timezone)')
    p.add_argument('--days', type=int, help='the last N days instead of resuming')
    p.add_argument('--full', action='store_true', help='refetch everything since MIXPANEL_START_DATE')
    p.add_argument('--events', nargs='+', help='only these event names')
    p.add_argument('--where', help='a Mixpanel where expression, e.g. properties["$os"]=="Mac OS X"')
    p.add_argument('--limit', type=int, help='cap events per request (max 100000)')
    p.set_defaults(run=cmd_fetch)

    sub.add_parser('events', parents=[common], help='event names with counts').set_defaults(run=cmd_events)

    p = sub.add_parser('props', parents=[common], help="an event's properties and commonest values")
    p.add_argument('name')
    p.add_argument('--all', action='store_true', help='include Mixpanel plumbing properties')
    p.set_defaults(run=cmd_props)

    p = sub.add_parser('user', parents=[common], help='one person: ids, activity, errors')
    p.add_argument('who')
    p.set_defaults(run=cmd_user)

    p = sub.add_parser('timeline', parents=[common], help='events in time order')
    p.add_argument('who', nargs='?')
    p.add_argument('--props', help='only these properties, comma-separated (default: all but plumbing)')
    p.add_argument('--limit', type=int, default=300, help='show the last N lines (0: all)')
    p.add_argument('--no-collapse', dest='collapse', action='store_false', help='one line per event')
    p.add_argument('--collapse-gap', type=float, default=120, help='seconds between repeats that still collapse')
    p.set_defaults(run=cmd_timeline)

    p = sub.add_parser('count', parents=[common], help='events grouped by property values')
    p.add_argument('--by', help='properties to group by, comma-separated (default: event)')
    p.add_argument('--by-day', action='store_true', help='also split by UTC day')
    p.set_defaults(run=cmd_count)

    args = parser.parse_args()
    if getattr(args, 'who', None) is None and not hasattr(args, 'who'):
        args.who = None
    args.run(args)


if __name__ == '__main__':
    main()
