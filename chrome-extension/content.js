// Retry in Another AI: content script for chatgpt.com and claude.ai.
//
// 1. Puts a "Retry in Claude" / "Retry in ChatGPT" button in the action bar under each assistant reply.
// 2. On click, reads the conversation up to the prompt that produced that reply. It asks the site's own
//    API first (the same requests the site makes, with the user's session), so it gets the real
//    messages, not what happens to be rendered; if that fails it falls back to the page's text.
// 3. Hands the result to the other site through chrome.storage and opens it; there the composer is
//    filled (not sent).
//
// Page structure this relies on (checked 2026-12-04, see harness/README.md):
//   ChatGPT: one [data-turn-key=<user message id>] per exchange; the reply carries
//            [data-chatgpt-selection-message-id=<assistant message id>]; its action bar is the
//            .turn-action-controls holding button[aria-label="Copy"]. After moving between chats the
//            previous chat's turns stay in the DOM, hidden, each chat in its own <main>.
//   Claude:  article[data-perf-row="human"|"assistant"][data-of=<message uuid>]; the reply's action
//            bar is [data-testid="message-actions"].

(() => {
    const SITE = location.hostname.endsWith('claude.ai') ? 'claude' : 'chatgpt';
    const OTHER = SITE === 'claude' ? 'chatgpt' : 'claude';
    const NAMES = { chatgpt: 'ChatGPT', claude: 'Claude' };
    const HANDOFF_KEY = 'retryHandoff';
    const HANDOFF_MAX_AGE_MS = 2 * 60 * 1000;
    const OPEN_URL = { chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/new' };

    // ---------------------------------------------------------------------------------------------
    // Analytics (the background forwards these to Mixpanel). Never breaks the page.
    // ---------------------------------------------------------------------------------------------
    function track(event, properties = {}) {
        try {
            chrome.runtime.sendMessage({ type: 'TRACK', event, properties }, () => void chrome.runtime.lastError);
        } catch {
            // extension reloaded or context gone
        }
    }

    // The background turns this into an `Error` event (mixpanel.js trackError). Each distinct error
    // once per page load: scan() runs on every DOM change and would otherwise repeat it.
    const reportedErrors = new Set();
    function reportError(functionName, error) {
        const key = `${functionName}:${error?.message || error}`;
        if (reportedErrors.has(key)) return;
        reportedErrors.add(key);
        try {
            chrome.runtime.sendMessage({
                type: 'ERROR',
                error: {
                    type: error?.name || typeof error,
                    message: String(error?.message || error).slice(0, 200),
                    stack: String(error?.stack || '').slice(0, 200),
                    context: `${SITE}:${functionName}`,
                    functionName
                }
            }, () => void chrome.runtime.lastError);
        } catch {
            // extension reloaded or context gone
        }
    }

    const storageGet = async (key) => {
        try { return (await chrome.storage.local.get([key]))[key]; } catch { return undefined; }
    };
    const storageSet = async (key, value) => {
        try { await chrome.storage.local.set({ [key]: value }); } catch { /* ignore */ }
    };

    // Is the user signed in on this site? true / false, or null when we can't tell. Never throws.
    async function checkSignedIn() {
        try {
            if (SITE === 'chatgpt') {
                const session = await fetch('/api/auth/session', { credentials: 'include' }).then((r) => r.json());
                return Boolean(session?.accessToken);
            }
            if (location.pathname.startsWith('/login')) return false;
            const response = await fetch('/api/organizations', { credentials: 'include' });
            return response.ok;
        } catch {
            return null;
        }
    }
    const withTimeout = (promise, ms, fallback) =>
        Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))]);

    // ---------------------------------------------------------------------------------------------
    // The snippet: what the person was retrying, scrubbed here before it leaves the browser, then
    // cut to 200 characters. Catches emails, phone numbers, card numbers and keys; not names.
    // ---------------------------------------------------------------------------------------------
    const SNIPPET_MAX = 200;

    function luhn(digits) {
        let sum = 0;
        for (let i = 0; i < digits.length; i++) {
            let d = Number(digits[digits.length - 1 - i]);
            if (i % 2) { d *= 2; if (d > 9) d -= 9; }
            sum += d;
        }
        return sum % 10 === 0;
    }

    function scrub(text) {
        let count = 0;
        const sub = (re, fn) => {
            text = text.replace(re, (...args) => {
                const out = typeof fn === 'function' ? fn(...args) : fn;
                if (out !== args[0]) count++;
                return out;
            });
        };
        // File names are never sent; the marker stays (not counted as a redaction).
        text = text.replace(/\[attached file:[^\]\n]*\]/g, '[attached file]');
        sub(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[secret]'); // JWT
        sub(/\b(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abposr]-[A-Za-z0-9-]{8,})/g, '[secret]');
        // Long base64 / hex runs (tokens, keys). A path or slug made of short words is left alone.
        sub(/[A-Za-z0-9+/=_-]{32,}/g, (m) => {
            if (/^[0-9a-fA-F]{32,}$/.test(m)) return '[secret]';
            const longest = Math.max(...m.split(/[/_-]/).map((s) => s.length));
            return /\d/.test(m) && /[A-Za-z]/.test(m) && longest >= 16 ? '[secret]' : m;
        });
        sub(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
        // Card-shaped: 13-19 digits, optionally grouped by spaces or dashes, passing Luhn.
        sub(/(?<![A-Za-z0-9])\d(?:[ -]?\d){12,18}(?![A-Za-z0-9])/g, (m) => (luhn(m.replace(/\D/g, '')) ? '[card]' : m));
        // Phone-shaped: 7+ digits with common separators. Dates (2026-12-05) are left alone.
        sub(/(?<![A-Za-z0-9])\+?\(?\d[\d\s().-]{5,}\d(?![A-Za-z0-9])/g, (m) => {
            const digits = m.replace(/\D/g, '');
            if (digits.length < 7 || /^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/.test(m.trim())) return m;
            return '[phone]';
        });
        return { text, count };
    }

    function makeSnippet(messages) {
        let latest = messages[messages.length - 1]?.text || '';
        // A chat that is itself a handoff: the question is after our wrapper.
        const wrapped = latest.match(HANDOFF_RE);
        if (wrapped) latest = wrapped[3];
        const { text, count } = scrub(latest.trim());
        return { snippet: text.slice(0, SNIPPET_MAX), snippet_redactions: count };
    }

    // What the last read dropped, for Retry Clicked: turns with no text, and API nodes the
    // content_type / recipient filters skipped (canvas, tool output, ...). Set by each reader.
    let readStats = { empty_turns: 0, skipped_nodes: 0 };

    // ---------------------------------------------------------------------------------------------
    // Styles
    // ---------------------------------------------------------------------------------------------
    const CSS = `
        .retry-in-another-ai {
            display: inline-flex; align-items: center; gap: 5px;
            width: auto !important; min-width: max-content; flex: none; box-sizing: border-box;
            height: 28px; margin-left: 4px; padding: 0 8px !important;
            background: transparent; color: inherit; opacity: 0.75;
            border: 1px solid rgba(127, 127, 127, 0.35); border-radius: 8px;
            font: inherit; font-size: 12.5px; font-weight: 500; line-height: 1;
            cursor: pointer; white-space: nowrap;
            transition: opacity 0.15s ease, background-color 0.15s ease;
        }
        .retry-in-another-ai:hover { opacity: 1; background: rgba(127, 127, 127, 0.12); }
        .retry-in-another-ai[disabled] { opacity: 0.5; cursor: progress; }
        .retry-in-another-ai svg.retry-logo { width: 14px; height: 14px; border-radius: 3px; flex: none; }
    `;
    const style = document.createElement('style');
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);

    const LOGOS = {
        claude: '<svg class="retry-logo" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg"><rect fill="#CC9B7A" width="512" height="512" rx="104"/><path fill="#1F1F1E" d="M318.663 149.787h-43.368l78.952 212.423 43.368.004-78.952-212.427zm-125.326 0l-78.952 212.427h44.255l15.932-44.608 82.846-.004 16.107 44.612h44.255l-79.126-212.427h-45.317zm-4.251 128.341l26.91-74.701 27.083 74.701h-53.993z"/></svg>',
        chatgpt: '<svg class="retry-logo" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg"><rect fill="#10A37F" width="512" height="512" rx="104"/><path fill="#fff" d="M378.68 230.011a71.432 71.432 0 003.654-22.541 71.383 71.383 0 00-9.783-36.064c-12.871-22.404-36.747-36.236-62.587-36.236a72.31 72.31 0 00-15.145 1.604 71.362 71.362 0 00-53.37-23.991h-.453l-.17.001c-31.297 0-59.052 20.195-68.673 49.967a71.372 71.372 0 00-47.709 34.618 72.224 72.224 0 00-9.755 36.226 72.204 72.204 0 0018.628 48.395 71.395 71.395 0 00-3.655 22.541 71.388 71.388 0 009.783 36.064 72.187 72.187 0 0077.728 34.631 71.375 71.375 0 0053.374 23.992H271l.184-.001c31.314 0 59.06-20.196 68.681-49.995a71.384 71.384 0 0047.71-34.619 72.107 72.107 0 009.736-36.194 72.201 72.201 0 00-18.628-48.394l-.003-.004z"/></svg>'
    };

    // ---------------------------------------------------------------------------------------------
    // Reading the conversation. Each reader returns [{ role: 'user'|'assistant', text }], oldest first,
    // ending with the user message that produced the clicked reply (the reply itself is left out).
    // ---------------------------------------------------------------------------------------------
    const clean = (text) => (text || '').replace(/​/g, '').replace(/\n{3,}/g, '\n\n').trim();

    function mergeAdjacent(messages) {
        const out = [];
        for (const m of messages) {
            if (!m.text) { readStats.empty_turns++; continue; }
            const last = out[out.length - 1];
            if (last && last.role === m.role) last.text += `\n\n${m.text}`;
            else out.push({ ...m });
        }
        return out;
    }

    function endAtLastUser(messages) {
        let end = messages.length;
        while (end > 0 && messages[end - 1].role !== 'user') end--;
        return messages.slice(0, end);
    }

    // ChatGPT API: GET /backend-api/conversation/<id> with the session's access token.
    async function chatgptFromApi(assistantMessageId) {
        readStats = { empty_turns: 0, skipped_nodes: 0 };
        const conversationId = (location.pathname.match(/\/c\/([0-9a-f-]{36})/) || [])[1];
        if (!conversationId) throw new Error('no conversation id in the URL');
        const session = await fetch('/api/auth/session', { credentials: 'include' }).then((r) => r.json());
        if (!session?.accessToken) throw new Error('not signed in');
        const response = await fetch(`/backend-api/conversation/${conversationId}`, {
            credentials: 'include',
            headers: { Authorization: `Bearer ${session.accessToken}` }
        });
        if (!response.ok) throw new Error(`conversation ${response.status}`);
        const data = await response.json();
        const mapping = data.mapping || {};
        // Start from the clicked reply's parent, or (no id) from the current leaf.
        let nodeId = assistantMessageId && mapping[assistantMessageId] ? mapping[assistantMessageId].parent : data.current_node;
        const chain = [];
        while (nodeId && mapping[nodeId]) {
            const node = mapping[nodeId];
            const message = node.message;
            if (message && !message.metadata?.is_visually_hidden_from_conversation && (message.recipient ?? 'all') === 'all') {
                const role = message.author?.role;
                const content = message.content || {};
                if ((role === 'user' || role === 'assistant') && ['text', 'multimodal_text'].includes(content.content_type)) {
                    const parts = (content.parts || []).map((part) => {
                        if (typeof part === 'string') return part;
                        if (part?.content_type === 'image_asset_pointer') return '[image]';
                        return '';
                    });
                    const files = (message.metadata?.attachments || []).map((a) => `[attached file: ${a.name}]`);
                    chain.unshift({ role, text: clean([...parts, ...files].join('\n')) });
                } else if (role === 'user' || role === 'assistant' || role === 'tool') {
                    readStats.skipped_nodes++;
                }
            } else if (message && !message.metadata?.is_visually_hidden_from_conversation && message.author?.role !== 'system') {
                readStats.skipped_nodes++;
            }
            nodeId = node.parent;
        }
        return endAtLastUser(mergeAdjacent(chain));
    }

    // Claude API: GET /api/organizations/<org>/chat_conversations/<uuid>?tree=True&rendering_mode=messages
    async function claudeFromApi(assistantMessageUuid) {
        readStats = { empty_turns: 0, skipped_nodes: 0 };
        const conversationId = (location.pathname.match(/\/chat\/([0-9a-f-]{36})/) || [])[1];
        if (!conversationId) throw new Error('no conversation id in the URL');
        const orgs = await fetch('/api/organizations', { credentials: 'include' }).then((r) => {
            if (!r.ok) throw new Error(`organizations ${r.status}`);
            return r.json();
        });
        const cookieOrg = (document.cookie.match(/(?:^|;\s*)lastActiveOrg=([^;]+)/) || [])[1];
        const org = orgs.find((o) => o.uuid === cookieOrg)
            || orgs.find((o) => (o.capabilities || []).includes('chat'))
            || orgs[0];
        if (!org) throw new Error('no organization');
        const response = await fetch(
            `/api/organizations/${org.uuid}/chat_conversations/${conversationId}?tree=True&rendering_mode=messages&render_all_tools=true`,
            { credentials: 'include' }
        );
        if (!response.ok) throw new Error(`conversation ${response.status}`);
        const data = await response.json();
        const byId = new Map((data.chat_messages || []).map((m) => [m.uuid, m]));
        const start = byId.get(assistantMessageUuid);
        let id = start ? start.parent_message_uuid : data.current_leaf_message_uuid;
        const chain = [];
        while (id && byId.has(id)) {
            const message = byId.get(id);
            const role = message.sender === 'human' ? 'user' : message.sender === 'assistant' ? 'assistant' : null;
            if (role) {
                const text = Array.isArray(message.content) && message.content.length
                    ? message.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n\n')
                    : message.text;
                // Content blocks other than text (tool use and results, thinking) are left out.
                if (Array.isArray(message.content)) readStats.skipped_nodes += message.content.filter((c) => c.type !== 'text').length;
                const files = [...(message.attachments || []), ...(message.files || message.files_v2 || [])]
                    .map((f) => `[attached file: ${f.file_name || f.name || 'file'}]`);
                chain.unshift({ role, text: clean([text, ...files].filter(Boolean).join('\n')) });
            }
            id = message.parent_message_uuid;
        }
        return endAtLastUser(mergeAdjacent(chain));
    }

    // Page fallbacks: what is rendered, in page order, up to the clicked reply.
    // Visible text of an element without screen-reader-only labels ("ChatGPT said:") or our own button.
    function visibleText(el) {
        if (!el) return '';
        const copy = el.cloneNode(true);
        copy.querySelectorAll('.sr-only, [data-conversation-role], .retry-in-another-ai, button').forEach((n) => n.remove());
        // ChatGPT clamps a long user message and adds a decorative "…" (the full text is still there).
        copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => { if (n.textContent.trim() === '…') n.remove(); });
        document.body.appendChild(copy); // innerText needs layout to keep line breaks
        copy.style.cssText = 'position:fixed;left:-99999px;top:0;width:800px;';
        const text = copy.innerText;
        copy.remove();
        return clean(text);
    }

    function chatgptFromPage(replyEl) {
        readStats = { empty_turns: 0, skipped_nodes: 0 };
        const messages = [];
        // After moving between chats ChatGPT keeps the previous chat's turns in the DOM, hidden, each
        // chat in its own <main>; read only the clicked reply's.
        const thread = replyEl.closest('main') || document;
        for (const turn of thread.querySelectorAll('[data-turn-key]')) {
            if (turn.querySelector('[data-conversation-role="user"]')) {
                // A message sent with only a file has no bubble.
                const user = visibleText(turn.querySelector('[data-user-message-bubble]'));
                messages.push({ role: 'user', text: user || '[attached file]' });
            }
            const reply = turn.querySelector('[data-chatgpt-assistant-response]');
            if (reply && reply.contains(replyEl)) break;
            if (reply) messages.push({ role: 'assistant', text: visibleText(reply) });
        }
        return endAtLastUser(mergeAdjacent(messages));
    }

    function claudeFromPage(article) {
        readStats = { empty_turns: 0, skipped_nodes: 0 };
        const messages = [];
        for (const row of document.querySelectorAll('article[data-perf-row]')) {
            if (row === article) break;
            const isUser = row.getAttribute('data-perf-row') === 'human';
            const body = isUser
                ? row.querySelector('[data-testid="user-message"]')
                : row.querySelector('[data-cds="Prose"]') || row.querySelector('[data-testid="assistant-message"]');
            messages.push({ role: isUser ? 'user' : 'assistant', text: visibleText(body) || (isUser ? '[attached file]' : '') });
        }
        return endAtLastUser(mergeAdjacent(messages));
    }

    // ---------------------------------------------------------------------------------------------
    // What lands in the other AI's composer
    // ---------------------------------------------------------------------------------------------
    // A chat that began with a handoff starts with our own wrapper; retrying it again unwraps that
    // first message so the transcript stays flat instead of nesting <conversation> blocks.
    const HANDOFF_RE = /^I'm continuing a conversation I (?:started|had) with ([^\n]+?)\. Here it is so far:\s*<conversation>\s*([\s\S]*)<\/conversation>\s*Pick up from there and answer my latest message:\s*([\s\S]*)$/;

    function formatHandoff(messages, from) {
        const last = messages[messages.length - 1];
        const earlier = messages.slice(0, -1);
        if (!earlier.length) return last.text;
        const names = [];
        const lines = [];
        earlier.forEach((m, i) => {
            const wrapped = i === 0 && m.role === 'user' && m.text.match(HANDOFF_RE);
            if (wrapped) {
                names.push(...wrapped[1].split(' and '));
                lines.push(wrapped[2].trim(), `Me: ${wrapped[3]}`);
            } else {
                lines.push(`${m.role === 'user' ? 'Me' : NAMES[from]}: ${m.text}`);
            }
        });
        if (!names.includes(NAMES[from])) names.push(NAMES[from]);
        const transcript = lines.join('\n\n');
        const opening = names.length > 1 ? `had with ${names.join(' and ')}` : `started with ${names[0]}`;
        return `I'm continuing a conversation I ${opening}. Here it is so far:\n\n` +
            `<conversation>\n${transcript}\n</conversation>\n\n` +
            `Pick up from there and answer my latest message:\n\n${last.text}`;
    }

    const LAST_CLICK_KEY = 'retryLastClickAt';

    // 0 = the latest reply on the page, 1 = the one before it, ...
    function replyIndexFromEnd(replyEl) {
        const replies = SITE === 'chatgpt'
            ? [...(replyEl.closest('main') || document).querySelectorAll('[data-chatgpt-assistant-response]')]
            : [...document.querySelectorAll('article[data-perf-row="assistant"]')];
        const i = replies.indexOf(replyEl);
        return i < 0 ? null : replies.length - 1 - i;
    }

    async function onRetryClick(button, { replyId, replyEl }) {
        const handoffId = crypto.randomUUID();
        const clickedAt = Date.now();
        button.disabled = true;
        try {
            let messages = [];
            let source = 'api';
            try {
                messages = SITE === 'chatgpt' ? await chatgptFromApi(replyId) : await claudeFromApi(replyId);
                if (!messages.length) throw new Error('empty');
            } catch (error) {
                source = 'page';
                track('Retry API Failed', { site: SITE, handoff_id: handoffId, reason: String(error?.message || error).slice(0, 120) });
                messages = SITE === 'chatgpt' ? chatgptFromPage(replyEl) : claudeFromPage(replyEl);
            }
            const apiMs = Date.now() - clickedAt;
            button.disabled = false;
            if (!messages.length) {
                track('Retry Failed', { from: SITE, to: OTHER, handoff_id: handoffId, reason: 'no_messages' });
                return;
            }
            const text = formatHandoff(messages, SITE);
            const all = messages.map((m) => m.text).join('\n');
            const lastClickAt = await storageGet(LAST_CLICK_KEY);
            track('Retry Clicked', {
                from: SITE,
                to: OTHER,
                handoff_id: handoffId,
                messages: messages.length,
                chars: text.length,
                user_chars: messages.filter((m) => m.role === 'user').reduce((n, m) => n + m.text.length, 0),
                assistant_chars: messages.filter((m) => m.role === 'assistant').reduce((n, m) => n + m.text.length, 0),
                empty_turns: readStats.empty_turns,
                skipped_nodes: readStats.skipped_nodes,
                source,
                api_ms: apiMs,
                reply_index_from_end: replyIndexFromEnd(replyEl),
                attachments: (all.match(/\[attached file/g) || []).length,
                images: (all.match(/\[image\]/g) || []).length,
                is_round_trip: messages[0].role === 'user' && HANDOFF_RE.test(messages[0].text),
                ms_since_last_click: typeof lastClickAt === 'number' ? clickedAt - lastClickAt : null,
                ...makeSnippet(messages)
            });
            storageSet(LAST_CLICK_KEY, clickedAt);
            await chrome.storage.local.set({ [HANDOFF_KEY]: { to: OTHER, from: SITE, text, at: Date.now(), id: handoffId } });
            // null when Chrome's popup blocker refused it (the click's user activation can expire
            // while the API reads above are awaited).
            const tab = window.open(OPEN_URL[OTHER], '_blank');
            track('Retry Tab Opened', { from: SITE, to: OTHER, handoff_id: handoffId, ok: tab != null, ms_since_click: Date.now() - clickedAt });
        } catch (error) {
            button.disabled = false;
            reportError('onRetryClick', error);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Buttons
    // ---------------------------------------------------------------------------------------------
    function makeButton(target) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'retry-in-another-ai';
        // ChatGPT squeezes action-bar buttons to icon width (32px) unless they carry this.
        button.setAttribute('data-turn-action-width', 'content');
        button.title = `Ask ${NAMES[OTHER]} the same thing, with this conversation as context`;
        button.innerHTML = `${LOGOS[OTHER]}<span>Retry in ${NAMES[OTHER]}</span>`;
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            onRetryClick(button, target);
        });
        return button;
    }

    function addChatgptButtons() {
        for (const reply of document.querySelectorAll('[data-chatgpt-assistant-response]')) {
            const turn = reply.closest('[data-turn-key]');
            if (!turn) continue;
            const copy = turn.querySelector('.turn-action-controls button[aria-label="Copy"]');
            const bar = copy?.parentElement;
            if (!bar || bar.querySelector('.retry-in-another-ai')) continue;
            const replyId = reply.querySelector('[data-chatgpt-selection-message-id]')?.getAttribute('data-chatgpt-selection-message-id')
                || reply.getAttribute('data-chatgpt-selection-message-id');
            bar.appendChild(makeButton({ replyId, replyEl: reply }));
        }
    }

    function addClaudeButtons() {
        for (const article of document.querySelectorAll('article[data-perf-row="assistant"]')) {
            if (article.getAttribute('data-perf-row-streaming') === 'true') continue;
            const bar = article.querySelector('[data-testid="message-actions"]');
            if (!bar || bar.querySelector('.retry-in-another-ai')) continue;
            const button = makeButton({ replyId: article.getAttribute('data-of'), replyEl: article });
            // Right after Claude's own buttons, before the hover-only timestamp at the end of the bar.
            const lastOwn = [...bar.querySelectorAll(':scope > button')].pop();
            if (lastOwn) lastOwn.after(button);
            else bar.appendChild(button);
        }
    }

    let scheduled = false;
    function scan() {
        if (scheduled) return;
        scheduled = true;
        setTimeout(() => {
            scheduled = false;
            try {
                if (SITE === 'chatgpt') addChatgptButtons();
                else addClaudeButtons();
            } catch (error) {
                console.warn('[Retry in Another AI] adding buttons failed', error);
                reportError('scan', error);
            }
        }, 150);
    }
    new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
    scan();

    // ---------------------------------------------------------------------------------------------
    // Reach and health: Site Active (once a day per site) and Buttons Missing (replies on the page
    // but none got a button, as happened unnoticed with 1.0).
    // ---------------------------------------------------------------------------------------------
    const SITE_ACTIVE_KEY = 'retrySiteActive';
    const countReplies = () => document.querySelectorAll(SITE === 'chatgpt'
        ? '[data-chatgpt-assistant-response]'
        : 'article[data-perf-row="assistant"]').length;
    const countBars = () => document.querySelectorAll(SITE === 'chatgpt'
        ? '.turn-action-controls button[aria-label="Copy"]'
        : '[data-testid="message-actions"]').length;
    const countButtons = () => document.querySelectorAll('.retry-in-another-ai').length;

    async function sendSiteActive() {
        try {
            const today = new Date().toISOString().slice(0, 10);
            const sent = (await storageGet(SITE_ACTIVE_KEY)) || {};
            if (sent[SITE] === today) return;
            await storageSet(SITE_ACTIVE_KEY, { ...sent, [SITE]: today });
            track('Site Active', { site: SITE, signed_in: await withTimeout(checkSignedIn(), 5000, null), buttons_added: countButtons() });
        } catch (error) {
            reportError('sendSiteActive', error);
        }
    }

    // Checked every 30 s for 10 minutes; fires when two checks in a row see replies and no button
    // (a reply still streaming has no action bar yet).
    let missingSeen = 0;
    let missingChecks = 0;
    const missingTimer = setInterval(() => {
        try {
            missingChecks++;
            const replies = countReplies();
            if (replies > 0 && countButtons() === 0) missingSeen++;
            else missingSeen = 0;
            if (missingSeen >= 2) {
                track('Buttons Missing', { site: SITE, replies_found: replies, bars_found: countBars(), path_kind: location.pathname.split('/')[1] || '' });
                clearInterval(missingTimer);
            } else if (missingChecks >= 20) {
                clearInterval(missingTimer);
            }
        } catch (error) {
            clearInterval(missingTimer);
            reportError('buttonsMissing', error);
        }
    }, 30000);
    setTimeout(sendSiteActive, 30000);

    // ---------------------------------------------------------------------------------------------
    // Receiving a handoff: fill the composer (not send)
    // ---------------------------------------------------------------------------------------------
    function findComposer() {
        const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const selector = SITE === 'chatgpt'
            ? 'form [contenteditable="true"].ProseMirror, #prompt-textarea[contenteditable="true"]'
            : 'form [contenteditable="true"], [data-testid="chat-input"] [contenteditable="true"]';
        return [...document.querySelectorAll(selector)].find(visible) || null;
    }

    const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // Fills the composer. Returns how the text landed: 'paste' (the editor handled our paste event;
    // Claude may have turned it into an attachment), 'insertText', or null when nothing landed.
    async function insertText(editor, text) {
        // Both sites restore an unsent draft shortly after the composer appears; let that land, then
        // clear it so the handoff replaces it instead of being appended to it.
        await tick(600);
        editor.focus();
        document.execCommand('selectAll', false, null);
        document.execCommand('delete', false, null);
        await tick(50);
        // A paste is what both editors (ProseMirror) handle best: line breaks kept, and Claude turns a
        // long paste into an attachment as it would for the user.
        const data = new DataTransfer();
        data.setData('text/plain', text);
        // The editor cancels a paste it handled (it may have become an attachment, with no text).
        const handled = !editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        await tick(50);
        if (handled || clean(editor.innerText)) return 'paste';
        document.execCommand('insertText', false, text);
        return clean(editor.innerText) ? 'insertText' : null;
    }

    // ---------------------------------------------------------------------------------------------
    // After the prefill: did they send it (Retry Sent), and did the site refuse it (Retry Send Error)?
    // ---------------------------------------------------------------------------------------------
    const SEND_WATCH_MS = 10 * 60 * 1000;
    const SEND_ERROR_WINDOW_MS = 15000;
    const SEND_BUTTON = SITE === 'chatgpt'
        ? '#composer-submit-button, button[data-testid="send-button"], form button[type="submit"][aria-label="Send" i]'
        : 'button[aria-label="Send message" i], button[aria-label="Send" i]';
    // The site's own error wording (UI text, never the user's). Matched only outside message bodies.
    const SEND_ERROR_RE = /too long|too large|exceeds? (?:the )?(?:length|context|message) limit|length limit/i;
    const MESSAGE_BODY = '[data-message-author-role], [data-testid="user-message"], [data-perf-row], .ProseMirror, [contenteditable="true"], .retry-in-another-ai';

    function watchAfterPrefill(editor, handoff, landedAs) {
        const prefilledAt = Date.now();
        const norm = (t) => clean(t).replace(/\s+/g, ' ');
        const baseline = norm(findComposer()?.innerText || editor.innerText || '');
        let sentAt = 0;
        let errorSent = false;
        const stopAt = prefilledAt + SEND_WATCH_MS;

        const onSend = () => {
            if (sentAt) return;
            sentAt = Date.now();
            const now = norm(findComposer()?.innerText || '');
            const edited = now.length !== baseline.length || now.slice(0, 200) !== baseline.slice(0, 200);
            track('Retry Sent', { site: SITE, from: handoff.from, handoff_id: handoff.id, ms_after_prefill: sentAt - prefilledAt, edited, landed_as: landedAs });
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('click', onClick, true);
            document.removeEventListener('submit', onSubmit, true);
            setTimeout(stop, SEND_ERROR_WINDOW_MS);
        };
        const onKey = (event) => {
            try {
                if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
                const composer = findComposer();
                if (composer && composer.contains(event.target)) onSend();
            } catch { /* never break the page */ }
        };
        const onClick = (event) => {
            try {
                if (event.target?.closest?.(SEND_BUTTON)) onSend();
            } catch { /* never break the page */ }
        };
        // The composer's form being submitted, however the site triggers it.
        const onSubmit = (event) => {
            try {
                const composer = findComposer();
                if (composer && event.target?.contains?.(composer)) onSend();
            } catch { /* never break the page */ }
        };
        const observer = new MutationObserver((records) => {
            try {
                if (errorSent) return;
                for (const record of records) {
                    for (const node of record.addedNodes) {
                        const el = node.nodeType === 1 ? node : node.parentElement;
                        if (!el || el.closest(MESSAGE_BODY)) continue;
                        const text = (el.innerText || el.textContent || '').trim();
                        if (!text || text.length > 300 || !SEND_ERROR_RE.test(text)) continue;
                        errorSent = true;
                        track('Retry Send Error', {
                            site: SITE, from: handoff.from, handoff_id: handoff.id,
                            reason: /too long|length|limit|too large/i.test(text) ? 'too_long' : 'other',
                            site_message: text.slice(0, 120), before_send: !sentAt, chars: handoff.text.length
                        });
                        return;
                    }
                }
            } catch { /* never break the page */ }
        });
        const stop = () => {
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('click', onClick, true);
            document.removeEventListener('submit', onSubmit, true);
            observer.disconnect();
            clearInterval(timer);
        };
        // Stop at 10 minutes unsent (checked each second; the tab leaving ends it anyway).
        const timer = setInterval(() => { if (!sentAt && Date.now() > stopAt) stop(); }, 1000);
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('click', onClick, true);
        document.addEventListener('submit', onSubmit, true);
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        window.addEventListener('pagehide', stop, { once: true });
    }

    async function receiveHandoff() {
        const stored = await chrome.storage.local.get([HANDOFF_KEY]);
        const handoff = stored[HANDOFF_KEY];
        if (!handoff || handoff.to !== SITE) return;
        const base = { site: SITE, from: handoff.from, handoff_id: handoff.id };
        const ageMs = Date.now() - handoff.at;
        // Not awaited before the prefill: Received goes out as soon as the check answers.
        const signedIn = withTimeout(checkSignedIn(), 5000, null);
        signedIn.then((value) => track('Retry Handoff Received', { ...base, age_ms: ageMs, signed_in: value, landing_path: location.pathname.split('/').slice(0, 2).join('/') }));
        if (ageMs > HANDOFF_MAX_AGE_MS) {
            await chrome.storage.local.remove(HANDOFF_KEY);
            track('Retry Prefill Failed', { ...base, reason: 'expired', age_ms: ageMs, signed_in: await signedIn });
            return;
        }
        const started = Date.now();
        while (Date.now() - started < 20000) {
            const editor = findComposer();
            if (editor) {
                await chrome.storage.local.remove(HANDOFF_KEY);
                const landedAs = await insertText(editor, handoff.text);
                if (landedAs) {
                    track('Retry Prefilled', { ...base, chars: handoff.text.length, landed_as: landedAs });
                    watchAfterPrefill(editor, handoff, landedAs);
                } else {
                    track('Retry Prefill Failed', { ...base, reason: 'insert_failed', chars: handoff.text.length, signed_in: await signedIn });
                }
                return;
            }
            await tick(300);
        }
        track('Retry Prefill Failed', { ...base, reason: 'no_composer', signed_in: await signedIn });
    }
    receiveHandoff().catch((error) => reportError('receiveHandoff', error));
})();
