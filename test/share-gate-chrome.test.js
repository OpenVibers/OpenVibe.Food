'use strict';
/**
 * The "not on the list" gate in a real headless Chrome (openvibe-shared 4.123.0's [data-ov-share-gate]): the plan page
 * carries markup only, ov-share.js draws the gate when it loads, signed out it offers Sign in, and a signed-in person
 * who is not on the list is offered Ask for access — with no console error and no CSP refusal.
 *
 * Skipped (exit 0) without Chrome, or with OV_SKIP_BROWSER=1; OV_REQUIRE_BROWSER=1 makes a missing Chrome an error. The
 * page is served by this repo's own app on a temporary database, so the CSP headers the browser sees are Food's.
 */
const assert = require('assert');
const h = require('openvibe-shared/browser-harness');
const c = require('./helpers/chrome');
c.needChrome('share-gate-chrome');
const { boot, check, done } = require('./helpers/boot');

const REFUSED = /Content Security Policy|Refused to (?:load|execute|apply)|Uncaught SyntaxError/i;

(async () => {
    const t = await boot();
    const SAME = { 'sec-fetch-site': 'same-origin' };
    const ada = t.network.addUser('ada');
    const cy = t.network.addUser('cy');
    const cookieOf = (user) => {
        const [name, ...rest] = t.signIn(user).split('=');
        return [name, rest.join('=')];
    };

    let browser;
    const pages = [];
    // Every console error, page error and browser log entry (a CSP refusal is one) of every page this test opened.
    const errors = () => pages.flatMap((p) => p.state.errors.map((e) => e.text));
    const settled = async (p) => {
        await c.until(p, "document.querySelector('#share-gate .ov-share-gate')", { timeout: 8000, why: 'the gate is drawn' });
        return await p.evaluate("document.querySelector('#share-gate').textContent.replace(/\\s+/g, ' ').trim()");
    };
    const open = async (as) => {
        const ctx = await browser.newContext();
        const p = await h.openPage(browser, ctx);
        pages.push(p);
        if (as) await c.setCookie(p, ...cookieOf(as), t.base);
        await p.goto(`${t.base}/plan/p/${id}`);
        return { p, ctx };
    };

    let id;
    try {
        await check('a plan shared with Specific people, with nobody on the list yet', async () => {
            const posted = await t.get('/plan', { as: ada, method: 'POST', form: { people: '3', days: '2', title: 'Our week' }, headers: SAME });
            assert.strictEqual(posted.status, 303, posted.text);
            id = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            assert.match(id, /^pln_[0-9A-Z]{26}$/);
            await t.ctx.sharing.setAudience(`user:${ada.subject}`, id, 'people');
        });

        await check('headless Chrome: the gate draws itself, signed out, with Sign in', async () => {
            browser = await c.start();
            const { p, ctx } = await open(null);
            assert.strictEqual(p.state.doc && p.state.doc.status, 404, 'the gate answers 404, never the plan');
            const text = await settled(p);
            assert.ok(/Sign in/.test(text), `signed out the gate offers Sign in, got: ${text}`);
            const href = await p.evaluate("document.querySelector('#share-gate .ov-share-gate a').getAttribute('href')");
            assert.match(href, /^\/auth\/login\?next=/);
            await ctx.dispose();
        });

        await check('headless Chrome: signed in as somebody not on the list, Ask for access', async () => {
            const { p, ctx } = await open(cy);
            const text = await settled(p);
            assert.ok(/Ask for access/.test(text), `a stranger is offered Ask for access, got: ${text}`);
            assert.ok(/@cy/.test(text), 'the gate names the account it is signed in as');
            await ctx.dispose();
        });

        await check('headless Chrome: no console error and no CSP refusal on the gate page', async () => {
            const refused = errors().filter((e) => REFUSED.test(e));
            assert.deepStrictEqual(refused, [], `the gate page was refused: ${refused.join(' | ')}`);
        });
    } finally {
        if (browser) await browser.close().catch(() => {});
        await t.close();
        done();
    }
})();
