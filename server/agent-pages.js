'use strict';
// The Markdown twins of OpenVibe.Food's public pages (openvibe-shared/agent-layer): the home, food near you,
// the meal planner, the food list and one food, delivery, food boxes and one box, the recipe library, recalls
// and one recall, and the update log.
//
// A twin is the page's own render: the page router answers the request in-process, signed out, so a twin cannot
// drift from the page a browser gets and never carries a signed-in person's view. A page that needs a person (a
// saved plan, a shared plan, a pantry), a missing food, a noindex view or a non-public page answers nothing and
// has no twin.
const TWIN_PATH_RE = /^\/(?:near|plan|foods(?:\/[^/]+)?|delivery|boxes(?:\/[^/]+)?|recipes|recipes\/library(?:\/[^/]+)?|recalls(?:\/[^/]+)?|updates)?$/;

/** Express parses a repeated query key into an array; mirror that for the in-process page render too. */
function queryObject(query) {
    const out = {};
    if (!query) return out;
    const entries = typeof query.entries === 'function' ? Array.from(query.entries()) : Object.entries(query);
    for (const [k, v] of entries) {
        if (Object.prototype.hasOwnProperty.call(out, k)) out[k] = Array.isArray(out[k]) ? [...out[k], v] : [out[k], v];
        else out[k] = v;
    }
    return out;
}

/** A request as an anonymous browser makes it: no session, no cookies. */
function anonymousRequest(path, query, host) {
    const search = query && query.toString() ? `?${query.toString()}` : '';
    const url = `${path}${search}`;
    return {
        method: 'GET', url, originalUrl: url, path, params: {}, query: queryObject(query),
        headers: { accept: 'text/html', host }, cookies: {}, body: undefined, protocol: 'https', secure: true,
        ip: '127.0.0.1', ips: ['127.0.0.1'], hostname: host,
        get(name) { return this.headers[String(name || '').toLowerCase()] || ''; },
        accepts(types) {
            if (!Array.isArray(types)) return 'text/html';
            return types.some((t) => t === 'html' || t === 'text/html') ? 'html' : false;
        },
        is() { return false; },
    };
}

/** A response that keeps what the page wrote, so the twin can be built from it. */
function captureResponse() {
    return {
        statusCode: 200, headers: {}, body: null, headersSent: false,
        status(code) { this.statusCode = code; return this; },
        set(name, value) { this.headers[String(name)] = value; return this; },
        setHeader(name, value) { this.headers[String(name)] = value; return this; },
        getHeader(name) { return this.headers[String(name)]; },
        get(name) { return this.headers[String(name)]; },
        removeHeader(name) { delete this.headers[String(name)]; },
        type(value) { this.headers['Content-Type'] = value === 'html' ? 'text/html; charset=utf-8' : String(value); return this; },
        location(url) { this.headers.Location = url; return this; },
        send(body) { this.body = body; this.headersSent = true; return this; },
        json(body) { this.body = JSON.stringify(body); this.headersSent = true; return this; },
        redirect(code, url) { this.statusCode = code; this.headers.Location = url; this.body = ''; this.headersSent = true; return this; },
        end(body) { if (body !== undefined) this.body = body; this.headersSent = true; return this; },
        cookie() { return this; }, clearCookie() { return this; },
    };
}

function createAgentPages({ router, host, current = null }) {
    async function renderPublicPage(path, { query } = {}) {
        const p = String(path || '/').replace(/\/+$/, '') || '/';
        if (!TWIN_PATH_RE.test(p)) return null;
        const req = anonymousRequest(p, query, host);
        req.viewer = { kind: 'anonymous' };
        const res = captureResponse();
        await new Promise((resolve) => {
            let settled = false;
            const finish = () => { if (!settled) { settled = true; resolve(); } };
            const send = res.send.bind(res);
            res.send = (body) => { send(body); finish(); return res; };
            const redirect = res.redirect.bind(res);
            res.redirect = (code, url) => { redirect(code, url); finish(); return res; };
            try { router(req, res, () => finish()); } catch { finish(); }
            const timer = setTimeout(finish, 10000);
            if (timer.unref) timer.unref();
        });
        // A page that needs a person, a missing page, a noindex view (a filter/comparison/query variant) or a page
        // that does not advertise its Markdown alternate has no twin.
        if (res.statusCode !== 200 || res.body == null) return null;
        const html = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body);
        if (!/^text\/html/i.test(String(res.headers['Content-Type'] || ''))) return null;
        const link = res.headers.Link || res.headers.link || '';
        if (!/rel="alternate"/.test(String(link))) return null;
        const context = current && current();
        if (context && context.res && /<meta\s+name=["']robots["']\s+content=["']\s*noindex/i.test(html)) {
            context.res.set('X-Robots-Tag', 'noindex, nofollow');
        }
        return { html };
    }

    return { renderPublicPage };
}

module.exports = { createAgentPages, TWIN_PATH_RE };
