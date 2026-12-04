#!/usr/bin/env node
//
// release.js: ship the extension to the Chrome Web Store from the command line (CWS API v2).
// Adapted from maxmemory's chrome-extension/scripts/release.js. This extension has no build step,
// so the package is the extension folder itself (minus harness/, scripts/, zips, docs, .env).
// Zero dependencies (Node 22+ for zlib.crc32).
//
//   node scripts/release.js status                    the store item's state; read-only
//   node scripts/release.js package                   zip the extension as release-<version>.zip
//   node scripts/release.js upload                    package + upload (does NOT submit)
//   node scripts/release.js publish --confirm [--staged]
//                                                     submit the uploaded version for review. Without
//                                                     --confirm it only says what it would submit.
//
// Bump "version" in manifest.json first: the store refuses an upload that does not raise it.
// Listing text, screenshots and visibility stay in the developer dashboard.
//
// Config, from the environment or the project's root .env (gitignored):
//   CWS_EXTENSION_ID          this extension's store id (required for status/upload/publish)
//   CWS_PUBLISHER_ID          defaults to the publisher maxmemory ships under
//   CWS_SERVICE_ACCOUNT_KEY   path to the service account JSON key; default
//                             <project>/secrets/chrome-web-store-service-account.json (gitignored)

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const EXTENSION_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ROOT = path.resolve(EXTENSION_ROOT, '..');

// KEY=value lines from the project's .env, without overriding the environment.
const envFile = path.join(PROJECT_ROOT, '.env');
if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
}

// Not secret: both appear in the store URL and the dashboard.
const PUBLISHER_ID = process.env.CWS_PUBLISHER_ID || 'badf3936-2d05-47a8-a016-dbd0f62c005e';
const EXTENSION_ID = process.env.CWS_EXTENSION_ID || '';
const KEY_PATH = process.env.CWS_SERVICE_ACCOUNT_KEY
    ? path.resolve(PROJECT_ROOT, process.env.CWS_SERVICE_ACCOUNT_KEY)
    : path.join(PROJECT_ROOT, 'secrets', 'chrome-web-store-service-account.json');

const API = 'https://chromewebstore.googleapis.com';
const ITEM = `publishers/${PUBLISHER_ID}/items/${EXTENSION_ID}`;
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';

// What never goes in the store package.
const EXCLUDE = new Set(['harness', 'scripts', 'package.json', 'README.md', '.env', '.env.example', 'node_modules']);

const fail = (message) => {
    console.error(`\n[release] ${message}`);
    process.exit(1);
};

const needItem = () => {
    if (!EXTENSION_ID) fail('CWS_EXTENSION_ID is not set. Put the store id (from the listing URL) in the project .env.');
};

// ---------------------------------------------------------------------------
// Auth: a service-account JWT exchanged for an access token
// ---------------------------------------------------------------------------

async function accessToken() {
    if (!fs.existsSync(KEY_PATH)) {
        fail(`No service account key at ${KEY_PATH}. Download one for the service account added in the dashboard, or set CWS_SERVICE_ACCOUNT_KEY.`);
    }
    const key = JSON.parse(fs.readFileSync(KEY_PATH, 'utf8'));
    const now = Math.floor(Date.now() / 1000);
    const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
        iss: key.client_email, scope: SCOPE, aud: key.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
    })}`;
    const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');

    const response = await fetch(key.token_uri || 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) fail(`Google refused the service account key (${response.status}): ${JSON.stringify(data)}`);
    return { token: data.access_token, email: key.client_email };
}

async function call(method, url, { token, body = null, contentType = null } = {}) {
    const response = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(contentType ? { 'Content-Type': contentType } : {}) },
        body
    });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (!response.ok) {
        const hint = response.status === 403
            ? '\n  403: is the Chrome Web Store API enabled in the service account\'s Google Cloud project, is its email added under Account in the developer dashboard, and does this item belong to that publisher?'
            : '';
        fail(`${method} ${url.replace(API, '')} failed with ${response.status}: ${JSON.stringify(data, null, 2)}${hint}`);
    }
    return data;
}

// ---------------------------------------------------------------------------
// Package: a minimal zip writer (deflate), so no dependency is needed
// ---------------------------------------------------------------------------

function zip(files) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const [name, data] of Object.entries(files)) {
        const nameBuf = Buffer.from(name, 'utf8');
        const deflated = zlib.deflateRawSync(data, { level: 9 });
        const crc = zlib.crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);           // version needed
        local.writeUInt16LE(0x0800, 6);       // UTF-8 names
        local.writeUInt16LE(8, 8);            // deflate
        local.writeUInt32LE(0, 10);           // time/date
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(deflated.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, nameBuf, deflated);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt32LE(0, 12);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(deflated.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);
        offset += 30 + nameBuf.length + deflated.length;
    }
    const centralSize = centrals.reduce((n, b) => n + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 8);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, end]);
}

const manifestVersion = () => JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, 'manifest.json'), 'utf8')).version;

function packageExtension() {
    const version = manifestVersion();
    const files = {};
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const full = path.join(dir, entry.name);
            const rel = path.relative(EXTENSION_ROOT, full).split(path.sep).join('/');
            if (dir === EXTENSION_ROOT && EXCLUDE.has(entry.name)) continue;
            if (entry.name.startsWith('.') || entry.name.endsWith('.zip') || entry.name.endsWith('.map')) continue;
            if (entry.isDirectory()) walk(full);
            else files[rel] = fs.readFileSync(full);
        }
    };
    walk(EXTENSION_ROOT);
    if (!files['manifest.json']) fail('No manifest.json in the extension folder.');
    const zipPath = path.join(EXTENSION_ROOT, `release-${version}.zip`);
    fs.writeFileSync(zipPath, zip(files));
    console.log(`[release] ${path.basename(zipPath)}: ${Object.keys(files).length} files (${Object.keys(files).join(', ')}), ${(fs.statSync(zipPath).size / 1024).toFixed(0)} KB, version ${version}`);
    return { zipPath, version };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function status() {
    needItem();
    const { token, email } = await accessToken();
    const data = await call('GET', `${API}/v2/${ITEM}:fetchStatus`, { token });
    console.log(`[release] ${EXTENSION_ID} as ${email}, local manifest ${manifestVersion()}`);
    console.log(JSON.stringify(data, null, 2));
    return data;
}

async function upload() {
    needItem();
    const { zipPath, version } = packageExtension();
    const { token } = await accessToken();
    console.log(`[release] Uploading ${path.basename(zipPath)} ...`);
    let data = await call('POST', `${API}/upload/v2/${ITEM}:upload`, {
        token, body: fs.readFileSync(zipPath), contentType: 'application/zip'
    });
    for (let i = 0; data.uploadState === 'UPLOAD_IN_PROGRESS' && i < 30; i++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        data = await call('GET', `${API}/v2/${ITEM}:fetchStatus`, { token });
    }
    console.log(JSON.stringify(data, null, 2));
    if (data.uploadState && data.uploadState !== 'SUCCEEDED') fail(`Upload ended in ${data.uploadState}.`);
    console.log(`\n[release] ${version} uploaded, not submitted. Submit it for review with:\n  node scripts/release.js publish --confirm`);
}

async function publish({ confirm, staged }) {
    needItem();
    const version = manifestVersion();
    const publishType = staged ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH';
    if (!confirm) {
        console.log(`[release] Would submit the uploaded package (local manifest ${version}) for review as ${publishType}.`);
        console.log('[release] Nothing sent. Add --confirm to submit.');
        return;
    }
    const { token } = await accessToken();
    const data = await call('POST', `${API}/v2/${ITEM}:publish`, {
        token, body: JSON.stringify({ publishType }), contentType: 'application/json'
    });
    console.log(JSON.stringify(data, null, 2));
    console.log(`\n[release] Submitted ${version} for review (${publishType}).`);
}

const [command, ...rest] = process.argv.slice(2);
const commands = {
    status: () => status(),
    package: () => packageExtension(),
    upload: () => upload(),
    publish: () => publish({ confirm: rest.includes('--confirm'), staged: rest.includes('--staged') })
};
if (!commands[command]) fail(`Usage: node scripts/release.js <${Object.keys(commands).join('|')}>`);
await commands[command]();
