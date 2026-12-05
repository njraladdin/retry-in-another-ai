// Retry in Another AI: content script for chatgpt.com and claude.ai.
//
// 1. Puts a "Continue in Claude" / "Continue in ChatGPT" button, with a ▾ menu (Copy conversation, other
//    AIs coming soon, Something wrong?), in the action bar under each assistant reply.
// 2. On click, opens the other site's tab at once (inside the click, so popup blockers allow it) with a
//    pending handoff, then reads the conversation up to the prompt that produced that reply. It asks
//    the site's own API first (the same requests the site makes, with the user's session), so it gets
//    the real messages, not what happens to be rendered; if that fails it falls back to the page's text.
// 3. Completes the handoff in chrome.storage; the new tab, waiting for it, fills the composer (not
//    sent). Every failure on either side shows a toast that says why and offers the text to copy.
// 4. ▾ Save conversation, and every Continue or Copy (Recent), go to the background, which keeps them
//    in the extension's IndexedDB on this computer (store.js); the toolbar popup lists them.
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
    // The chat's own title when the API gave it (ChatGPT `title`, Claude `name`). Set by each reader.
    let readTitle = '';

    // ---------------------------------------------------------------------------------------------
    // Styles
    // ---------------------------------------------------------------------------------------------
    const CSS = `
        /* The pill: [logo Continue in X | ▾]. The group carries the border; both halves are buttons. */
        .retry-in-another-ai {
            display: inline-flex; align-items: stretch; flex: none; box-sizing: border-box;
            height: 28px; margin-left: 4px; padding: 0;
            color: inherit; opacity: 0.75;
            border: 1px solid rgba(127, 127, 127, 0.35); border-radius: 8px; overflow: hidden;
            font: inherit; font-size: 12.5px; font-weight: 500; line-height: 1; white-space: nowrap;
            transition: opacity 0.15s ease;
        }
        .retry-in-another-ai:hover, .retry-in-another-ai.retry-open, .retry-in-another-ai:focus-within { opacity: 1; }
        .retry-in-another-ai > button {
            display: inline-flex; align-items: center; gap: 5px;
            width: auto !important; min-width: 0; height: auto !important; margin: 0; box-sizing: border-box;
            background: transparent; color: inherit; border: 0; border-radius: 0;
            font: inherit; cursor: pointer; white-space: nowrap;
            transition: background-color 0.15s ease;
        }
        .retry-in-another-ai > .retry-main { padding: 0 8px !important; min-width: max-content; }
        .retry-in-another-ai > .retry-caret {
            padding: 0 5px !important; border-left: 1px solid rgba(127, 127, 127, 0.35);
            font-size: 10px; justify-content: center;
        }
        .retry-in-another-ai > button:hover, .retry-in-another-ai.retry-open > .retry-caret { background: rgba(127, 127, 127, 0.12); }
        .retry-in-another-ai > button:focus-visible { outline: 2px solid rgba(127, 127, 127, 0.6); outline-offset: -2px; }
        .retry-in-another-ai > button[disabled] { opacity: 0.5; cursor: progress; }
        .retry-in-another-ai svg.retry-logo, .retry-menu svg.retry-logo { width: 14px; height: 14px; border-radius: 3px; flex: none; }

        /* Menu and toasts live on <body> (fixed), so Claude's hover-only bar can't hide them. */
        .retry-ui {
            --retry-bg: #ffffff; --retry-fg: #1f1f1f; --retry-muted: rgba(31, 31, 31, 0.55);
            --retry-line: rgba(0, 0, 0, 0.1); --retry-hover: rgba(0, 0, 0, 0.06);
            position: fixed; z-index: 2147483000; box-sizing: border-box;
            background: var(--retry-bg); color: var(--retry-fg);
            border: 1px solid var(--retry-line); border-radius: 12px;
            box-shadow: 0 8px 28px rgba(0, 0, 0, 0.18);
            font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
            font-size: 13px; line-height: 1.35; text-align: left;
        }
        .retry-ui.retry-dark {
            --retry-bg: #2b2b2b; --retry-fg: #ececec; --retry-muted: rgba(236, 236, 236, 0.55);
            --retry-line: rgba(255, 255, 255, 0.12); --retry-hover: rgba(255, 255, 255, 0.08);
        }
        .retry-ui * { box-sizing: border-box; }
        .retry-menu { min-width: 230px; padding: 5px; }
        .retry-menu [role="menuitem"] {
            display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 9px;
            background: transparent; color: inherit; border: 0; border-radius: 8px;
            font: inherit; text-align: left; cursor: pointer;
        }
        .retry-menu [role="menuitem"]:hover, .retry-menu [role="menuitem"]:focus { background: var(--retry-hover); outline: none; }
        .retry-menu .retry-hint, .retry-menu .retry-soon { margin-left: auto; padding-left: 12px; color: var(--retry-muted); font-size: 11.5px; }
        .retry-menu .retry-soon { text-transform: lowercase; }
        .retry-menu hr { margin: 5px 4px; border: 0; border-top: 1px solid var(--retry-line); }
        .retry-menu .retry-dot { width: 14px; height: 14px; border-radius: 4px; flex: none; display: inline-block; }
        .retry-toast { width: max-content; max-width: min(380px, calc(100vw - 24px)); padding: 11px 12px 11px 14px; display: flex; gap: 10px; align-items: flex-start; }
        .retry-toast .retry-toast-body { flex: 1; }
        .retry-toast .retry-toast-note { margin-top: 3px; color: var(--retry-muted); font-size: 12px; }
        .retry-toast .retry-toast-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
        .retry-toast .retry-toast-actions:empty { display: none; }
        .retry-toast button {
            padding: 5px 10px; border-radius: 8px; border: 1px solid var(--retry-line);
            background: transparent; color: inherit; font: inherit; font-size: 12.5px; cursor: pointer;
        }
        .retry-toast button:hover { background: var(--retry-hover); }
        .retry-toast button.retry-primary { background: var(--retry-fg); color: var(--retry-bg); border-color: transparent; }
        .retry-toast .retry-close { border: 0; padding: 0 2px; font-size: 16px; line-height: 1; color: var(--retry-muted); }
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
    // includeReply: end with the clicked reply itself (saving) instead of the prompt before it.
    async function chatgptFromApi(assistantMessageId, includeReply = false) {
        readStats = { empty_turns: 0, skipped_nodes: 0 };
        readTitle = '';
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
        readTitle = typeof data.title === 'string' ? data.title.trim() : '';
        // Start from the clicked reply's parent (or the reply, to include it), or (no id) from the
        // current leaf.
        const clicked = assistantMessageId && mapping[assistantMessageId];
        let nodeId = clicked ? (includeReply ? assistantMessageId : clicked.parent) : data.current_node;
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
        return includeReply ? mergeAdjacent(chain) : endAtLastUser(mergeAdjacent(chain));
    }

    // Claude API: GET /api/organizations/<org>/chat_conversations/<uuid>?tree=True&rendering_mode=messages
    async function claudeFromApi(assistantMessageUuid, includeReply = false) {
        readStats = { empty_turns: 0, skipped_nodes: 0 };
        readTitle = '';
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
        readTitle = typeof data.name === 'string' ? data.name.trim() : '';
        const byId = new Map((data.chat_messages || []).map((m) => [m.uuid, m]));
        const start = byId.get(assistantMessageUuid);
        let id = start ? (includeReply ? start.uuid : start.parent_message_uuid) : data.current_leaf_message_uuid;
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
        return includeReply ? mergeAdjacent(chain) : endAtLastUser(mergeAdjacent(chain));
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

    function chatgptFromPage(replyEl, includeReply = false) {
        readStats = { empty_turns: 0, skipped_nodes: 0 };
        readTitle = '';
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
            const isClicked = reply && reply.contains(replyEl);
            if (isClicked && !includeReply) break;
            if (reply) messages.push({ role: 'assistant', text: visibleText(reply) });
            if (isClicked) break;
        }
        return includeReply ? mergeAdjacent(messages) : endAtLastUser(mergeAdjacent(messages));
    }

    function claudeFromPage(article, includeReply = false) {
        readStats = { empty_turns: 0, skipped_nodes: 0 };
        readTitle = '';
        const messages = [];
        for (const row of document.querySelectorAll('article[data-perf-row]')) {
            if (row === article && !includeReply) break;
            const isUser = row.getAttribute('data-perf-row') === 'human';
            const body = isUser
                ? row.querySelector('[data-testid="user-message"]')
                : row.querySelector('[data-cds="Prose"]') || row.querySelector('[data-testid="assistant-message"]');
            messages.push({ role: isUser ? 'user' : 'assistant', text: visibleText(body) || (isUser ? '[attached file]' : '') });
            if (row === article) break;
        }
        return includeReply ? mergeAdjacent(messages) : endAtLastUser(mergeAdjacent(messages));
    }

    // ---------------------------------------------------------------------------------------------
    // What lands in the other AI's composer
    // ---------------------------------------------------------------------------------------------
    // A chat that began with a handoff starts with our own wrapper; retrying it again unwraps that
    // first message so the transcript stays flat instead of nesting <conversation> blocks. A saved
    // conversation (it ends with a reply) closes with "My next message:" instead.
    const HANDOFF_RE = /^I'm continuing a conversation I (?:started|had) with ([^\n]+?)\. Here it is so far:\s*<conversation>\s*([\s\S]*)<\/conversation>\s*Pick up from there(?: and answer my latest message:|\. My next message:)\s*([\s\S]*)$/;

    // The transcript of `earlier` and its opening line ("I'm continuing a conversation I ...").
    function transcriptOf(earlier, from) {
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
        const opening = names.length > 1 ? `had with ${names.join(' and ')}` : `started with ${names[0]}`;
        return `I'm continuing a conversation I ${opening}. Here it is so far:\n\n` +
            `<conversation>\n${lines.join('\n\n')}\n</conversation>`;
    }

    function formatHandoff(messages, from) {
        const last = messages[messages.length - 1];
        const earlier = messages.slice(0, -1);
        if (!earlier.length) return last.text;
        return `${transcriptOf(earlier, from)}\n\nPick up from there and answer my latest message:\n\n${last.text}`;
    }

    // A saved conversation ends with a reply: the whole chat, then room for the next message.
    function formatSaved(messages, from) {
        if (messages[messages.length - 1].role === 'user') return formatHandoff(messages, from);
        return `${transcriptOf(messages, from)}\n\nPick up from there. My next message:\n\n`;
    }

    const LAST_CLICK_KEY = 'retryLastClickAt';
    // The newest handoff this device made or received, so a feedback report can be matched to its
    // Mixpanel timeline.
    const LAST_HANDOFF_KEY = 'retryLastHandoffId';
    // How long a freshly loaded tab looks for a handoff written just after it loaded (the click
    // opens the tab first and writes the pending marker in the same moment), and how long it waits
    // for a pending handoff to be completed by the source tab (a 128k-character chat can take a few
    // seconds to read).
    const LATE_HANDOFF_WINDOW_MS = 4000;
    const PENDING_WAIT_MS = 60000;
    const OTHER_AIS = ['Gemini', 'Grok', 'Perplexity', 'DeepSeek'];
    const VERSION = (() => { try { return chrome.runtime.getManifest()?.version || ''; } catch { return ''; } })();

    // 0 = the latest reply on the page, 1 = the one before it, ...
    function replyIndexFromEnd(replyEl) {
        const replies = SITE === 'chatgpt'
            ? [...(replyEl.closest('main') || document).querySelectorAll('[data-chatgpt-assistant-response]')]
            : [...document.querySelectorAll('article[data-perf-row="assistant"]')];
        const i = replies.indexOf(replyEl);
        return i < 0 ? null : replies.length - 1 - i;
    }

    // Reads the conversation up to the clicked reply: the site's API first, the page's text if that
    // fails. Never throws; messages is [] when both come back empty.
    async function readConversation({ replyId, replyEl }, handoffId, { includeReply = false } = {}) {
        const startedAt = Date.now();
        let messages = [];
        let source = 'api';
        try {
            messages = SITE === 'chatgpt' ? await chatgptFromApi(replyId, includeReply) : await claudeFromApi(replyId, includeReply);
            if (!messages.length) throw new Error('empty');
        } catch (error) {
            source = 'page';
            track('Retry API Failed', { site: SITE, handoff_id: handoffId, reason: String(error?.message || error).slice(0, 120) });
            try {
                messages = SITE === 'chatgpt' ? chatgptFromPage(replyEl, includeReply) : claudeFromPage(replyEl, includeReply);
            } catch (pageError) {
                reportError('readFromPage', pageError);
                messages = [];
            }
        }
        return { messages, source, apiMs: Date.now() - startedAt, title: readTitle };
    }

    // ---------------------------------------------------------------------------------------------
    // Keeping conversations (Saved and Recent). The background stores them in the extension's
    // IndexedDB, on this computer only. Fire-and-forget: never in the way of a handoff.
    // ---------------------------------------------------------------------------------------------
    const TITLE_MAX = 60;
    function conversationTitle(read) {
        if (read.title) return read.title;
        // The tab's title is the chat's on both sites ("<name> - Claude"); bare "ChatGPT" / "Claude" isn't.
        const pageTitle = document.title.replace(/\s*[-|–]\s*(Claude|ChatGPT)\s*$/i, '').trim();
        if (pageTitle && !/^(ChatGPT|Claude|New chat)$/i.test(pageTitle)) return pageTitle;
        let first = read.messages.find((m) => m.role === 'user')?.text || '';
        const wrapped = first.match(HANDOFF_RE);
        if (wrapped) first = wrapped[3];
        first = first.replace(/\s+/g, ' ').trim();
        return first.length > TITLE_MAX ? `${first.slice(0, TITLE_MAX - 1).trimEnd()}…` : first || 'Untitled conversation';
    }

    function conversationRecord(read, text) {
        const id = (location.pathname.match(SITE === 'chatgpt' ? /\/c\/([0-9a-f-]{36})/ : /\/chat\/([0-9a-f-]{36})/) || [])[1];
        return {
            conversation_id: id || location.pathname,
            title: conversationTitle(read),
            from_site: SITE,
            source_url: location.origin + location.pathname,
            messages: read.messages,
            text
        };
    }

    // Resolves to the background's answer ({ ok, is_update }), or { ok: false }.
    function storeConversation(kind, read, text) {
        return new Promise((resolve) => {
            try {
                chrome.runtime.sendMessage({ type: 'STORE_CONVERSATION', kind, conversation: conversationRecord(read, text) }, (answer) => {
                    void chrome.runtime.lastError;
                    resolve(answer || { ok: false });
                });
            } catch (error) {
                reportError('storeConversation', error);
                resolve({ ok: false });
            }
        });
    }

    // The properties Retry Clicked and Conversation Copied share, so copies read like continues.
    function readProperties(read, target, handoffId, text) {
        const { messages } = read;
        const all = messages.map((m) => m.text).join('\n');
        return {
            from: SITE,
            handoff_id: handoffId,
            messages: messages.length,
            chars: text.length,
            user_chars: messages.filter((m) => m.role === 'user').reduce((n, m) => n + m.text.length, 0),
            assistant_chars: messages.filter((m) => m.role === 'assistant').reduce((n, m) => n + m.text.length, 0),
            empty_turns: readStats.empty_turns,
            skipped_nodes: readStats.skipped_nodes,
            source: read.source,
            api_ms: read.apiMs,
            reply_index_from_end: replyIndexFromEnd(target.replyEl),
            attachments: (all.match(/\[attached file/g) || []).length,
            images: (all.match(/\[image\]/g) || []).length,
            is_round_trip: messages[0].role === 'user' && HANDOFF_RE.test(messages[0].text),
            ...makeSnippet(messages)
        };
    }

    // What's on screen of this chat, for "Copy what's visible" when neither reader got anything.
    function visibleThreadText(replyEl) {
        try {
            const thread = SITE === 'chatgpt' ? replyEl.closest('main') : replyEl.closest('main') || replyEl.parentElement;
            return visibleText(thread);
        } catch {
            return '';
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Clipboard. Needs the click's user activation, which can expire while the API read is awaited,
    // so the write starts inside the click with a ClipboardItem whose text resolves later.
    // ---------------------------------------------------------------------------------------------
    function copyWithTextarea(text) {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;left:-99999px;top:0;opacity:0;';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        area.remove();
        return ok;
    }

    // textPromise resolves to the text (or null for nothing to copy). Resolves true when copied.
    async function copyLater(textPromise) {
        let started = null;
        try {
            if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
                const blob = textPromise.then((text) => {
                    if (!text) throw new Error('nothing to copy');
                    return new Blob([text], { type: 'text/plain' });
                });
                started = navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
            }
        } catch {
            started = null;
        }
        if (started) {
            try { await started; return true; } catch { /* fall through */ }
        }
        const text = await textPromise.catch(() => null);
        if (!text) return false;
        try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
        return copyWithTextarea(text);
    }

    // ---------------------------------------------------------------------------------------------
    // Menu and toasts: our own small UI, on <body>, following the site's light or dark theme.
    // ---------------------------------------------------------------------------------------------
    function isDark(fromEl) {
        try {
            const root = document.documentElement;
            if (root.classList.contains('dark') || root.dataset.theme === 'dark' || root.dataset.mode === 'dark') return true;
            if (root.classList.contains('light') || root.dataset.theme === 'light' || root.dataset.mode === 'light') return false;
            const color = getComputedStyle(fromEl || document.body).color.match(/\d+(\.\d+)?/g);
            if (color) return (0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2]) > 140;
        } catch { /* ignore */ }
        return matchMedia('(prefers-color-scheme: dark)').matches;
    }

    function el(tag, props = {}, children = []) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(props)) {
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else if (key === 'html') node.innerHTML = value;
            else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
            else node.setAttribute(key, value);
        }
        for (const child of [].concat(children)) if (child) node.append(child);
        return node;
    }

    function place(box, anchor) {
        const margin = 8;
        const width = box.offsetWidth;
        const height = box.offsetHeight;
        if (!anchor) {
            box.style.left = `${Math.max(margin, (innerWidth - width) / 2)}px`;
            box.style.top = '16px';
            return;
        }
        const r = anchor.getBoundingClientRect();
        let left = Math.min(r.left, innerWidth - width - margin);
        let top = r.bottom + 6;
        if (top + height > innerHeight - margin) top = Math.max(margin, r.top - height - 6);
        box.style.left = `${Math.max(margin, left)}px`;
        box.style.top = `${top}px`;
    }

    let currentToast = null;
    // { text, actions: [{ label, primary, onClick(button) }], anchor, kind } ; anchor null = top centre.
    function showToast({ text, note = '', actions = [], anchor = null, ms = 15000 }) {
        closeToast();
        const body = el('div', { class: 'retry-toast-body' }, [el('div', { text }), note ? el('div', { class: 'retry-toast-note', text: note }) : null]);
        const row = el('div', { class: 'retry-toast-actions' });
        body.append(row);
        const toast = el('div', { class: `retry-ui retry-toast${isDark(anchor) ? ' retry-dark' : ''}`, role: 'status', 'aria-live': 'polite' }, [
            body,
            el('button', { class: 'retry-close', 'aria-label': 'Close', text: '×', onclick: closeToast })
        ]);
        for (const action of actions) {
            const button = el('button', { class: action.primary ? 'retry-primary' : '', text: action.label });
            button.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                action.onClick(button);
            });
            row.append(button);
        }
        document.body.appendChild(toast);
        place(toast, anchor && anchor.isConnected && anchor.getBoundingClientRect().width ? anchor : null);
        let timer = null;
        const arm = () => { clearTimeout(timer); if (ms) timer = setTimeout(closeToast, ms); };
        toast.addEventListener('mouseenter', () => clearTimeout(timer));
        toast.addEventListener('mouseleave', arm);
        arm();
        currentToast = { toast, stop: () => clearTimeout(timer) };
        return toast;
    }
    function closeToast() {
        if (!currentToast) return;
        currentToast.stop();
        currentToast.toast.remove();
        currentToast = null;
    }
    // A copy action for a toast: copies, then says so on the button itself.
    function copyAction(label, getText, { kind, primary = true }) {
        return {
            label,
            primary,
            onClick: async (button) => {
                const ok = await copyLater(Promise.resolve().then(getText));
                button.textContent = ok ? 'Copied. Paste it into any AI.' : 'Copy failed';
                if (ok) track('Fallback Copied', { site: SITE, kind });
            }
        };
    }
    const feedbackAction = (surface, extra) => ({ label: 'Something wrong?', onClick: () => openFeedback(surface, extra) });

    // "Something wrong?" opens the extension's feedback page in a new tab (the background opens it:
    // a page can't open chrome-extension:// URLs itself).
    async function openFeedback(surface, extra = {}) {
        const handoffId = extra.handoff_id || (await storageGet(LAST_HANDOFF_KEY)) || '';
        const params = new URLSearchParams({ site: SITE, surface, v: VERSION });
        if (extra.kind) params.set('kind', extra.kind);
        if (handoffId) params.set('handoff_id', handoffId);
        track('Feedback Opened', { surface, site: SITE, kind: extra.kind || null });
        try {
            chrome.runtime.sendMessage({ type: 'OPEN_FEEDBACK', query: params.toString() }, () => void chrome.runtime.lastError);
        } catch (error) {
            reportError('openFeedback', error);
        }
    }

    function failureShown(kind) {
        track('Failure Shown', { kind, site: SITE });
    }

    // ---------------------------------------------------------------------------------------------
    // Continue in X: open the tab first, inside the click (popup blockers allow it then), then read
    // the conversation and complete the handoff the new tab is already waiting for.
    // ---------------------------------------------------------------------------------------------
    function onContinue(group, target, surface) {
        const handoffId = crypto.randomUUID();
        const clickedAt = Date.now();
        const anchor = group.querySelector('.retry-main') || group;
        const handoffBase = { to: OTHER, from: SITE, id: handoffId };
        try {
            // Not awaited: the write is on its way before window.open returns, and the new tab only
            // reads storage once its page has loaded.
            chrome.storage.local.set({ [HANDOFF_KEY]: { ...handoffBase, at: clickedAt, pending: true } }).catch(() => {});
            storageSet(LAST_HANDOFF_KEY, handoffId);
        } catch { /* extension reloaded */ }
        let tab = null;
        try { tab = window.open(OPEN_URL[OTHER], '_blank'); } catch { tab = null; }
        track('Retry Tab Opened', { from: SITE, to: OTHER, handoff_id: handoffId, ok: tab != null, ms_since_click: Date.now() - clickedAt, surface });
        finishContinue(group, target, surface, { handoffId, clickedAt, anchor, handoffBase, tabOpened: tab != null })
            .catch((error) => reportError('onContinue', error));
    }

    async function finishContinue(group, target, surface, { handoffId, clickedAt, anchor, handoffBase, tabOpened }) {
        const main = group.querySelector('.retry-main');
        if (main) main.disabled = true;
        let read;
        try {
            read = await readConversation(target, handoffId);
        } finally {
            if (main) main.disabled = false;
        }
        if (!read.messages.length) {
            track('Retry Failed', { from: SITE, to: OTHER, handoff_id: handoffId, reason: 'no_messages', surface });
            // The new tab is open and waiting: tell it, so it explains instead of sitting empty.
            await chrome.storage.local.set({ [HANDOFF_KEY]: { ...handoffBase, at: Date.now(), failed: true } }).catch(() => {});
            showFailureA(target, anchor, handoffId);
            return;
        }
        const text = formatHandoff(read.messages, SITE);
        const lastClickAt = await storageGet(LAST_CLICK_KEY);
        track('Retry Clicked', {
            ...readProperties(read, target, handoffId, text),
            to: OTHER,
            surface,
            ms_since_last_click: typeof lastClickAt === 'number' ? clickedAt - lastClickAt : null
        });
        storageSet(LAST_CLICK_KEY, clickedAt);
        await chrome.storage.local.set({ [HANDOFF_KEY]: { ...handoffBase, text, at: Date.now() } });
        storeConversation('recent', read, text);
        if (!tabOpened) {
            // The browser refused the new tab. The handoff waits 2 minutes for one opened by hand.
            failureShown('blocked');
            showToast({
                anchor,
                text: `Your browser blocked the new tab. Open ${NAMES[OTHER]} and the conversation will be filled in.`,
                actions: [
                    { label: `Open ${NAMES[OTHER]}`, primary: true, onClick: () => { window.open(OPEN_URL[OTHER], '_blank'); closeToast(); } },
                    copyAction('Copy conversation', () => text, { kind: 'blocked', primary: false })
                ]
            });
        }
    }

    // a. Neither the API nor the page gave us the conversation.
    function showFailureA(target, anchor, handoffId) {
        failureShown('a');
        const visible = visibleThreadText(target.replyEl);
        showToast({
            anchor,
            text: "Couldn't read this conversation.",
            actions: [
                visible ? copyAction("Copy what's visible", () => visible, { kind: 'a' }) : null,
                feedbackAction('toast', { kind: 'a', handoff_id: handoffId })
            ].filter(Boolean)
        });
    }

    // Copy conversation (menu, or a toast's copy button that has to read first).
    function onCopyConversation(group, target, surface, kind) {
        const handoffId = crypto.randomUUID();
        const anchor = group.querySelector('.retry-main') || group;
        storageSet(LAST_HANDOFF_KEY, handoffId);
        let read = null;
        const textPromise = readConversation(target, handoffId).then((result) => {
            read = result;
            return result.messages.length ? formatHandoff(result.messages, SITE) : null;
        });
        copyLater(textPromise).then(async (ok) => {
            const text = await textPromise.catch(() => null);
            if (!text) {
                track('Retry Failed', { from: SITE, to: 'clipboard', handoff_id: handoffId, reason: 'no_messages', surface });
                showFailureA(target, anchor, handoffId);
                return;
            }
            if (!ok) {
                // No user activation left (a slow read): one more click copies it.
                showToast({ anchor, text: 'Ready to copy.', actions: [copyAction('Copy conversation', () => text, { kind: kind || 'copy_retry' })] });
                return;
            }
            track('Conversation Copied', { ...readProperties(read, target, handoffId, text), surface });
            storeConversation('recent', read, text);
            if (kind) track('Fallback Copied', { site: SITE, kind });
            showToast({ anchor, text: 'Copied. Paste it into any AI.', ms: 4000 });
        }).catch((error) => reportError('onCopyConversation', error));
    }

    // ▾ Save conversation: the chat up to and including the clicked reply.
    async function onSave(group, target) {
        const anchor = group.querySelector('.retry-main') || group;
        const read = await readConversation(target, null, { includeReply: true });
        if (!read.messages.length) {
            track('Retry Failed', { from: SITE, to: 'saved', handoff_id: null, reason: 'no_messages', surface: 'menu' });
            showFailureA(target, anchor, null);
            return;
        }
        const answer = await storeConversation('saved', read, formatSaved(read.messages, SITE));
        if (!answer?.ok) {
            showToast({ anchor, text: "Couldn't save this conversation.", actions: [feedbackAction('toast', { kind: 'save' })] });
            return;
        }
        showToast({
            anchor,
            text: answer.is_update ? 'Saved again (updated). Find it in the extension\'s popup.' : 'Saved. Find it in the extension\'s popup.',
            note: 'Click the extension\'s icon in the toolbar, top right ↗ (under the puzzle piece if it isn\'t pinned).',
            ms: 7000
        });
    }

    function onOtherAi(group, target, ai) {
        track('Other AI Clicked', { ai: ai.toLowerCase(), site: SITE });
        showToast({
            anchor: group.querySelector('.retry-main') || group,
            text: `Continue in ${ai} is coming. Your click counts as a vote. For now:`,
            actions: [{
                label: 'Copy conversation',
                primary: true,
                onClick: () => { closeToast(); onCopyConversation(group, target, 'toast', 'other_ai'); }
            }]
        });
    }

    // ---------------------------------------------------------------------------------------------
    // The ▾ menu. Kept as a list of items so later chunks (saving conversations) can add to it.
    // ---------------------------------------------------------------------------------------------
    const COPY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
    const HELP_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>';
    const SAVE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';
    const DOT_ICON = '<span class="retry-dot" style="border:1.5px dashed currentColor;opacity:.45" aria-hidden="true"></span>';

    function menuItems(group, target) {
        return [
            { html: `${LOGOS[OTHER]}<span>Continue in ${NAMES[OTHER]}</span>`, run: () => onContinue(group, target, 'menu') },
            { html: `${COPY_ICON}<span>Copy conversation</span><span class="retry-hint">paste into any AI</span>`, run: () => onCopyConversation(group, target, 'menu') },
            { html: `${SAVE_ICON}<span>Save conversation</span><span class="retry-hint">on this computer</span>`, run: () => onSave(group, target).catch((error) => reportError('onSave', error)) },
            'divider',
            ...OTHER_AIS.map((ai) => ({ html: `${DOT_ICON}<span>${ai}</span><span class="retry-soon">soon</span>`, run: () => onOtherAi(group, target, ai) })),
            'divider',
            { html: `${HELP_ICON}<span>Something wrong?</span>`, run: () => openFeedback('menu') }
        ];
    }

    let openMenu = null;
    function closeMenu({ focusCaret = false } = {}) {
        if (!openMenu) return;
        const { menu, group, cleanup } = openMenu;
        openMenu = null;
        cleanup();
        menu.remove();
        group.classList.remove('retry-open');
        const caret = group.querySelector('.retry-caret');
        caret?.setAttribute('aria-expanded', 'false');
        if (focusCaret) caret?.focus();
    }

    function toggleMenu(group, target) {
        if (openMenu && openMenu.group === group) { closeMenu(); return; }
        closeMenu();
        closeToast();
        const menu = el('div', { class: `retry-ui retry-menu${isDark(group) ? ' retry-dark' : ''}`, role: 'menu', 'aria-label': 'Retry in Another AI' });
        for (const item of menuItems(group, target)) {
            if (item === 'divider') { menu.append(el('hr', { role: 'separator' })); continue; }
            menu.append(el('button', {
                type: 'button',
                role: 'menuitem',
                tabindex: '-1',
                html: item.html,
                onclick: (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    closeMenu();
                    item.run();
                }
            }));
        }
        document.body.appendChild(menu);
        place(menu, group);
        group.classList.add('retry-open');
        group.querySelector('.retry-caret')?.setAttribute('aria-expanded', 'true');
        const items = [...menu.querySelectorAll('[role="menuitem"]')];
        items[0]?.focus({ preventScroll: true });

        const onDown = (event) => {
            if (!menu.contains(event.target) && !group.contains(event.target)) closeMenu();
        };
        const onKey = (event) => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu({ focusCaret: true }); return; }
            if (!menu.contains(document.activeElement)) return;
            const i = items.indexOf(document.activeElement);
            const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (move) { event.preventDefault(); items[(i + move + items.length) % items.length].focus(); }
            if (event.key === 'Home') { event.preventDefault(); items[0].focus(); }
            if (event.key === 'End') { event.preventDefault(); items[items.length - 1].focus(); }
            if (event.key === 'Tab') closeMenu();
        };
        const onScroll = (event) => { if (!menu.contains(event.target)) closeMenu(); };
        const onResize = () => closeMenu();
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', onResize);
        openMenu = {
            menu,
            group,
            cleanup: () => {
                document.removeEventListener('pointerdown', onDown, true);
                document.removeEventListener('keydown', onKey, true);
                window.removeEventListener('scroll', onScroll, true);
                window.removeEventListener('resize', onResize);
            }
        };
        track('Menu Opened', { site: SITE });
    }

    // ---------------------------------------------------------------------------------------------
    // Buttons
    // ---------------------------------------------------------------------------------------------
    function makeButton(target) {
        const group = document.createElement('span');
        group.className = 'retry-in-another-ai';
        const main = document.createElement('button');
        main.type = 'button';
        main.className = 'retry-main';
        // ChatGPT squeezes action-bar buttons to icon width (32px) unless they carry this.
        main.setAttribute('data-turn-action-width', 'content');
        main.title = `Open ${NAMES[OTHER]} with this conversation so far, ready to send`;
        main.innerHTML = `${LOGOS[OTHER]}<span>Continue in ${NAMES[OTHER]}</span>`;
        main.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            onContinue(group, target, 'button');
        });
        const caret = document.createElement('button');
        caret.type = 'button';
        caret.className = 'retry-caret';
        caret.setAttribute('data-turn-action-width', 'content');
        caret.setAttribute('aria-haspopup', 'menu');
        caret.setAttribute('aria-expanded', 'false');
        caret.setAttribute('aria-label', 'More: copy or save the conversation, other AIs, feedback');
        caret.title = 'More options';
        caret.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        caret.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleMenu(group, target);
        });
        caret.addEventListener('keydown', (event) => {
            if (event.key === 'ArrowDown' && !openMenu) { event.preventDefault(); toggleMenu(group, target); }
        });
        group.append(main, caret);
        return group;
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

    const readHandoff = async () => (await chrome.storage.local.get([HANDOFF_KEY]))[HANDOFF_KEY];

    // Polls storage every 250 ms until accept(handoff) is true or ms pass; the handoff, or null.
    async function waitForHandoff(accept, ms) {
        const until = Date.now() + ms;
        for (;;) {
            const handoff = await readHandoff().catch(() => undefined);
            if (handoff && accept(handoff)) return handoff;
            if (Date.now() >= until) return null;
            await tick(250);
        }
    }

    // b. The source tab couldn't read the conversation (or never finished).
    function showFailureB() {
        failureShown('b');
        showToast({
            text: `Couldn't bring the conversation over from ${NAMES[OTHER]}.`,
            actions: [feedbackAction('toast', { kind: 'b' })],
            ms: 0
        });
    }

    async function receiveHandoff() {
        const loadedAt = Date.now();
        const forUs = (h) => Boolean(h && h.to === SITE);
        let handoff = await readHandoff();
        if (!forUs(handoff)) {
            // The click that opened this tab writes its pending marker as the tab opens; it can land
            // just after this page loaded. Only a marker that new counts, so tabs that were already
            // open never pick up a handoff meant for a new one.
            handoff = await waitForHandoff((h) => forUs(h) && h.at >= loadedAt - LATE_HANDOFF_WINDOW_MS, LATE_HANDOFF_WINDOW_MS);
            if (!handoff) return;
        }
        if (Date.now() - handoff.at > HANDOFF_MAX_AGE_MS) {
            const ageMs = Date.now() - handoff.at;
            const base = { site: SITE, from: handoff.from, handoff_id: handoff.id };
            await chrome.storage.local.remove(HANDOFF_KEY);
            const signedIn = await withTimeout(checkSignedIn(), 5000, null);
            track('Retry Handoff Received', { ...base, age_ms: ageMs, signed_in: signedIn, landing_path: location.pathname.split('/').slice(0, 2).join('/') });
            track('Retry Prefill Failed', { ...base, reason: 'expired', age_ms: ageMs, signed_in: signedIn });
            return;
        }
        const signedIn = withTimeout(checkSignedIn(), 5000, null);
        // The source tab is still reading: wait for it to complete (or replace) the handoff.
        const waitStarted = Date.now();
        while (handoff.pending) {
            const id = handoff.id;
            const next = await waitForHandoff((h) => !forUs(h) || h.id !== id || !h.pending, Math.max(0, waitStarted + PENDING_WAIT_MS - Date.now()));
            if (!next) {
                await chrome.storage.local.remove(HANDOFF_KEY);
                track('Retry Prefill Failed', { site: SITE, from: handoff.from, handoff_id: id, reason: 'source_timeout', waited_ms: Date.now() - waitStarted, signed_in: await signedIn });
                showFailureB();
                return;
            }
            if (!forUs(next)) return;
            handoff = next;
        }
        const waitedMs = Date.now() - waitStarted;
        const base = { site: SITE, from: handoff.from, handoff_id: handoff.id };
        storageSet(LAST_HANDOFF_KEY, handoff.id);
        // Not awaited before the prefill: Received goes out as soon as the check answers.
        signedIn.then((value) => track('Retry Handoff Received', { ...base, age_ms: Date.now() - handoff.at, waited_ms: waitedMs, signed_in: value, landing_path: location.pathname.split('/').slice(0, 2).join('/') }));
        if (handoff.failed) {
            await chrome.storage.local.remove(HANDOFF_KEY);
            track('Retry Prefill Failed', { ...base, reason: 'source_failed', signed_in: await signedIn });
            showFailureB();
            return;
        }
        const copyHandoff = (kind) => copyAction('Copy conversation', () => handoff.text, { kind });
        let filled = false;
        // c. Signed out: the handoff stays in storage for its 2 minutes, so the page that loads after
        // signing in still fills it.
        signedIn.then((value) => {
            if (value !== false || filled) return;
            failureShown('c');
            showToast({ text: `Sign in to ${NAMES[SITE]}, then the conversation will be filled in.`, actions: [copyHandoff('c')], ms: 0 });
        });
        // d. No composer, or it wouldn't take the text.
        const showFailureD = () => {
            failureShown('d');
            showToast({ text: "Couldn't fill the message box.", actions: [copyHandoff('d'), feedbackAction('toast', { kind: 'd', handoff_id: handoff.id })], ms: 0 });
        };
        const started = Date.now();
        while (Date.now() - started < 20000) {
            const editor = findComposer();
            if (editor) {
                await chrome.storage.local.remove(HANDOFF_KEY);
                const landedAs = await insertText(editor, handoff.text);
                if (landedAs) {
                    filled = true;
                    closeToast();
                    track('Retry Prefilled', { ...base, chars: handoff.text.length, landed_as: landedAs });
                    watchAfterPrefill(editor, handoff, landedAs);
                } else {
                    track('Retry Prefill Failed', { ...base, reason: 'insert_failed', chars: handoff.text.length, signed_in: await signedIn });
                    showFailureD();
                }
                return;
            }
            await tick(300);
        }
        const signedInNow = await signedIn;
        track('Retry Prefill Failed', { ...base, reason: 'no_composer', signed_in: signedInNow });
        // Signed out already has its toast (c) and keeps the handoff for after sign-in.
        if (signedInNow !== false) showFailureD();
    }
    receiveHandoff().catch((error) => reportError('receiveHandoff', error));
})();
