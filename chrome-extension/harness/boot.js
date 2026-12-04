// Runs on chatgpt.com / claude.ai as the body of `new Function(window.name)(options)`. load.html put
// it in window.name after `const P = {files, css, stub, version, builtAt}`. Starts the content
// scripts as Chrome would, each handed the stubbed `chrome` (stub.js) instead of the page's own.
//
// options (optional): { seed: { key: value } } puts values in the stubbed chrome.storage.local
// before the scripts start, e.g. the conversation the other site's Retry button handed over:
//   new Function(window.name)({ seed: { messageForClaude: '<p>User: hi</p>' } })

const options = arguments[0] || {};
if (window.__retry) return { status: 'already injected', builtAt: window.__retry.builtAt, hint: 'reload the page to inject again' };

// A reload clears window.name; this tab's sessionStorage keeps the code for the next injection:
//   new Function(sessionStorage.retryHarness)()
if (window.name.startsWith('const P = ')) sessionStorage.setItem('retryHarness', window.name);

const chrome = new Function('options', `${P.stub}\n//# sourceURL=retry-harness/stub.js`)(options);
const rt = window.__retry;
rt.builtAt = P.builtAt;
rt.version = P.version;

// A window the content scripts see: `load` has already fired by the time we inject, so a load
// listener runs at once (Chrome injects at document_idle, usually before load). window.open is
// recorded in __retry.opened and does not open a tab unless __retry.allowOpen = true.
const pageWindow = window;
const fakeWindow = new Proxy(pageWindow, {
    get(target, key) {
        if (key === 'addEventListener') {
            return (type, listener, ...rest) => {
                if (type === 'load' && document.readyState === 'complete') {
                    setTimeout(() => listener.call(pageWindow, new Event('load')), 0);
                    return;
                }
                return pageWindow.addEventListener(type, listener, ...rest);
            };
        }
        if (key === 'open') {
            return (url, ...rest) => {
                rt.opened.push({ at: Date.now(), url: String(url) });
                return rt.allowOpen ? pageWindow.open(url, ...rest) : null;
            };
        }
        const value = Reflect.get(target, key);
        return typeof value === 'function' && !/^[A-Z]/.test(String(key)) ? value.bind(target) : value;
    }
});
// The content script reads conversations from the site's API with the user's session. In the harness
// that is off unless __retry.allowApi = true, so a walk exercises the page fallback by default and
// reads nothing private. Calls are recorded in __retry.apiCalls either way.
const fakeFetch = (input, init) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    rt.apiCalls.push({ at: Date.now(), url, allowed: rt.allowApi });
    if (!rt.allowApi) return Promise.reject(new TypeError('Retry harness: API reads are off (set __retry.allowApi = true)'));
    return pageWindow.fetch(input, init);
};
// alert() would block the page (and Claude's javascript_tool); record it instead.
const fakeAlert = (message) => { rt.alerts.push(String(message)); };

// The page's CSP refuses <style> it didn't write; adopt the scripts' styles as constructed sheets.
const stylesBefore = new Set(document.querySelectorAll('style'));
const adopt = (cssText) => {
    if (!cssText) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(cssText);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
};
adopt(P.css);

const errors = [];
for (const file of P.files) {
    try {
        new Function('chrome', 'window', 'alert', 'fetch', `${file.src}\n//# sourceURL=retry/${file.name}`)(chrome, fakeWindow, fakeAlert, fakeFetch);
    } catch (error) {
        errors.push(`${file.name}: ${error.message}`);
    }
}
for (const style of document.querySelectorAll('style')) {
    if (!stylesBefore.has(style)) adopt(style.textContent);
}
return { status: 'injected', files: P.files.length, errors, version: P.version, builtAt: P.builtAt, path: location.pathname };
