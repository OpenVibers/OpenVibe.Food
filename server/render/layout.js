'use strict';

/**
 * Page shell. Every page is server-rendered through openvibe-shared/shell and is complete without JavaScript:
 *   - <head>: title, description, canonical, robots (pages are noindex unless they say otherwise), Open Graph/Twitter,
 *     JSON-LD (openvibe-shared/seo), plus this service's extras: the shared app icon, the stylesheet, the boost marker
 *   - the OpenVibe Frame: theme-loader, web-runtime, navbar and footer scripts (the shell boots the
 *     navbar; the footer is initialised below), a <noscript> navigation bar and the server-rendered footer
 *   - the product's own script only where a page offers an in-browser convenience
 */
const crypto = require('crypto');
const ovServe = require('openvibe-shared/serve');
const fs = require('fs');
const path = require('path');
const appIcon = require('openvibe-shared/app-icon');
const frame = require('openvibe-shared/frame');
const shell = require('openvibe-shared/shell');
const seo = require('openvibe-shared/seo');
const { linkHeaderTags } = require('openvibe-shared/agent-layer');
const cache = require('openvibe-shared/cache-policy');
const { html, raw, esc } = require('./html');
const { foldBlock } = require('./short');
const { TWIN_PATH_RE } = require('../agent-pages');
const seoPages = require('../seo-pages');

const NETWORK_URL = 'https://openvibe.network';
const SITE_NAME = 'OpenVibe.Food';
const TAGLINE = 'What should we eat?';
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
// The product's own places: the main ones carry an icon (phones get them as the bottom tab bar), the rest fold into
// the navbar's More (Shared 4.22). Search is the navbar's magnifier and What shipped is the footer's.
const NAV = [
    // 'Near you': a phone's bottom tab fits about ten letters, and 'Food near you' read 'Food near …' (11-03).
    { label: 'Near you', href: '/near', icon: 'fa-location-dot' },
    { label: 'Meal plan', href: '/plan', icon: 'fa-list-check' },
    { label: 'Food boxes', href: '/boxes', icon: 'fa-utensils' },
    { label: 'Recipes', href: '/recipes', icon: 'fa-book' },
    { label: 'Cupboard', href: '/pantry', icon: 'fa-house' },
    { label: 'Food list', href: '/foods', more: true },
    { label: 'Delivery', href: '/delivery', more: true },
];


/** The Markdown twin links for this page view, including its query (without ?format=markdown). */
function twinLinksFor(o, described, status) {
    const personal = o.viewer && o.viewer.kind === 'user';
    const allowed = o.twin !== undefined ? Boolean(o.twin) : Boolean(o.index);
    if (personal || status === 404 || !allowed) return null;
    const raw = String(o.path || '/');
    const qi = raw.indexOf('?');
    const rawPath = qi >= 0 ? raw.slice(0, qi) : raw;
    const rawQuery = qi >= 0 ? raw.slice(qi + 1) : '';
    const pathname = rawPath.replace(/\/+$/, '') || '/';
    if (!TWIN_PATH_RE.test(pathname)) return null;
    const query = rawQuery.split('&').filter(Boolean).filter((part) => part.split('=')[0] !== 'format').join('&');
    const base = String(o.config.baseUrl).replace(/\/+$/, '');
    const baseUrl = described ? described.url : `${base}${pathname === '/' ? '/' : pathname}`;
    return linkHeaderTags(`${baseUrl}${query ? `?${query}` : ''}`, '/llms.txt');
}

const hashes = new Map();
function assetVersion(rel) {
    if (hashes.has(rel)) return hashes.get(rel);
    let v = 'dev';
    try { v = crypto.createHash('sha256').update(fs.readFileSync(path.join(PUBLIC_DIR, rel))).digest('hex').slice(0, 10); } catch { /* missing asset */ }
    hashes.set(rel, v);
    return v;
}
const asset = (rel) => `/${rel}?v=${assetVersion(rel)}`;

// The deployed release (app.js sets it from openvibe-shared/release): openvibe-shared/boost swaps a page in place only
// between pages of the same release, and does a normal load across a deploy.
let RELEASE = 'dev';
function setRelease(id) { if (id) RELEASE = String(id); }

/**
 * o: title, description, body (html), viewer, config, path, index (default false), scripts [rel],
 *    crumbs [{ label, href }], jsonLd [nodes] (serialised by openvibe-shared/seo), styles [openvibe-shared stylesheet names], localStyles [this service's own extra stylesheets under public/, e.g. css/recipes.css]
 */
function renderPage(o) {
    const viewer = o.viewer || { kind: 'anonymous' };
    const signedIn = viewer.kind === 'user';
    const pathNow = o.path || '/';
    const pathname = pathNow.split('?')[0] || '/';
    const loginNext = encodeURIComponent(pathNow);
    const described = o.described !== undefined ? o.described
        : (o.index && o.status !== 404 ? seoPages.describePage({ path: pathname, baseUrl: o.config.baseUrl, title: o.title, answer: o.answer }) : null);
    const canonical = described ? described.url : `${o.config.baseUrl}${pathNow.split('?')[0]}`;
    // A public page names its Markdown twin when its route allows a public twin (indexable by default; the
    // public noindex recipe pages opt in) and the twin path exists. A signed-in page, a 404 and excluded views
    // (comparisons, filters, incomplete recalls) name none. The links include the view's query, not ?format.
    const status = o.status || 200;
    const twinLinks = o.twinLinks !== undefined ? o.twinLinks : twinLinksFor(o, described, status);
    const nav = {
        service: 'food',
        apiBase: NETWORK_URL,
        links: NAV.map((l) => ({ label: l.label, href: l.href, ...(l.icon ? { icon: l.icon } : {}), ...(l.more ? { more: true } : {}), active: pathNow === l.href || pathNow.startsWith(`${l.href}/`) })),
        appBar: true,   // phones: the five places with icons as the bottom tab bar, More for the rest (Shared 4.20)
        history: { type: 'page', title: o.title || SITE_NAME },
        silentLogin: `${o.config.baseUrl}/auth/login?silent=1&next={url}`,
        sessionUrl: '/auth/me',
        tokenUrl: '/auth/navbar-token',
        loginUrl: '/auth/login?next={path}',           // filled from the current page (boost moves between pages)
        logoutUrl: '/auth/logout?next={path}',   // Sign out in the shared navbar ends this site's session too
        notificationsRealtime: true,             // the bell hears new notifications over OpenVibe.Events (Shared 1.22.0)
    };
    const footer = { service: 'food', variant: 'auto', path: pathNow.split('?')[0], mount: '#ov-footer', brandName: SITE_NAME, updates: '/updates' };   // full on the front page only (Shared 4.19)
    const account = signedIn
        ? html`Signed in as <strong>${viewer.displayName || viewer.username || 'you'}</strong> · <a href="/auth/logout?next=${loginNext}">Sign out</a>`
        : html`<a href="/auth/login?next=${loginNext}">Sign in with OpenVibe</a>`;
    const crumbs = (o.crumbs || []).length
        ? html`<nav class="crumbs" aria-label="Breadcrumbs">${o.crumbs.map((c, i) => html`${i ? ' / ' : ''}${c.href ? html`<a href="${c.href}">${c.label}</a>` : c.label}`)}</nav>`
        : '';
    const scripts = (o.scripts || []).map((rel) => html`<script src="${asset(rel)}" defer></script>`);
    const headLines = [
        twinLinks ? twinLinks.head : '',
        `<meta name="referrer" content="${o.noReferrer ? 'no-referrer' : 'strict-origin-when-cross-origin'}">`,
        appIcon.headTags({ site: 'food' }),
        seo.feedLinkTags({ rss: '/feed.xml', atom: '/feed.atom', json: '/feed.json', title: 'OpenVibe.Food: new recipes' }),
        `<link rel="stylesheet" href="${asset('css/app.css')}">`,
        ...(o.styles || []).map((name) => `<link rel="stylesheet" href="${esc(ovServe.url(name))}">`),
        ...(o.localStyles || []).map((rel) => `<link rel="stylesheet" href="${asset(rel)}">`),
        ...(o.inlineStyles || []).map((css) => `<style>${css}</style>`),
        o.head || '',
        render(scripts),
        `<meta name="ov-boost" content="food@${esc(RELEASE)}">`,
        `<script src="${ovServe.url('boost.js')}" data-main="#main" defer></script>`,
    ].filter(Boolean).join('');
    return shell.page({
        name: SITE_NAME,
        lang: 'en',
        title: described ? described.title : (o.title || `${SITE_NAME}: ${TAGLINE}`),
        titleSuffix: o.title ? ` · ${SITE_NAME}` : '',
        siteName: SITE_NAME,
        description: described ? described.answer : (o.description || `${SITE_NAME} — ${TAGLINE}`),
        canonical,
        agentLayer: false,
        llms: '/llms.txt',
        robots: described ? described.robots : (o.index ? 'index, follow' : 'noindex, nofollow'),
        jsonLd: [...(described ? described.jsonLd : []), ...(o.jsonLd || []).filter(Boolean)],
        home: '/',
        navLinks: NAV,
        navbar: nav,
        footer,
        head: headLines,
        body: `<a class="skip" href="#main">Skip to content</a>
<div id="navbar-mount"></div>
<noscript><div class="account-bar" role="navigation" aria-label="Account">${render(account)}</div></noscript>
<main id="main" class="page"${o.viewOpen ? ` data-ov-view-open="${esc(o.viewOpen)}"` : ''}>
${render(crumbs) ? `${render(crumbs)}\n` : ''}${render(o.body)}
${o.path === '/' ? foldBlock({ id: 'shipped', head: `<h2 id="h-shipped">Recently shipped on ${SITE_NAME}</h2>`, html: frame.shipped({ service: 'food', title: `Recently shipped on ${SITE_NAME}` }) }) : ''}
</main>
<script>
window.__OV_PAGE = ${JSON.stringify({ navbar: nav, footer }).replace(/</g, '\\u003c')};
document.addEventListener('DOMContentLoaded', function () {
  try { if (window.OpenVibeFooter) OpenVibeFooter.init(window.__OV_PAGE.footer); } catch (e) { /* the Frame is optional */ }
});
</script>`,
    });
}

function render(v) { return require('./html').render(v); }

/** Send a page; a page rendered for a signed-in person is private and never cached. */
function send(res, status, o) {
    // A page rendered for a signed-in person names them in the account bar: never shared caches.
    const personal = o.viewer && o.viewer.kind === 'user';
    if (!res.get('Cache-Control')) res.set('Cache-Control', !personal && o.cache ? o.cache : cache.htmlHeaders({ private: true }));
    // The same address can serve signed-out Markdown, and HTML still varies with the session cookie.
    res.set('Vary', 'Cookie, Accept');
    const described = o.described !== undefined ? o.described
        : (o.index && status !== 404
            ? seoPages.describePage({ path: (o.path || '/').split('?')[0] || '/', baseUrl: o.config.baseUrl, title: o.title, answer: o.answer })
            : null);
    const twinLinks = o.twinLinks !== undefined ? o.twinLinks : twinLinksFor(o, described, status);
    // The Link header names the same Markdown twin and llms.txt as the page head.
    if (twinLinks && twinLinks.header) res.set('Link', twinLinks.header);
    if (!described || /noindex/i.test(String(described.robots || ''))) res.set('X-Robots-Tag', 'noindex, nofollow');
    res.status(status).type('html').send(renderPage({ ...o, status, described, twinLinks }));
}

module.exports = { renderPage, send, asset, assetVersion, setRelease, SITE_NAME, NETWORK_URL, NAV, raw, html };
