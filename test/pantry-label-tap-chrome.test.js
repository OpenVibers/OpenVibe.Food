'use strict';
const assert = require('assert');
const { boot } = require('./helpers/boot');
const h = require('openvibe-shared/browser-harness');
if (!h.findChrome()) throw new Error('Chrome is required for pantry-label-tap-chrome');
const foods = require('../server/food/foods');
const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('not really a jpeg, the stub does not look').toString('base64');
function idx(slug) { return foods.FOODS.findIndex((f) => f.slug === slug); }
async function boxes(p, sel) {
    return JSON.parse(await p.evaluate(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const inp = e.querySelector('input'); return { h: r.height, w: r.width, x: r.left + r.width / 2, y: r.top + r.height / 2, checked: inp ? inp.checked : null, hit: !!(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('label')) }; }))`));
}
async function tap(p, sel, i = 0) {
    const b = JSON.parse(await p.evaluate(`(() => { const e = document.querySelectorAll(${JSON.stringify(sel)})[${i}]; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'left', clickCount: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: 1 });
}
(async () => {
    const ai = { async run() { return { runId: 'run_1', output: { items: [{ food: idx('eggs-dozen'), seen: 'receipt line', confidence: 'high' }, { food: idx('whole-milk'), seen: 'receipt line', confidence: 'medium' }], unlisted: [], gaps: [] } }; } };
    const t = await boot({ env: { OV_AI_INTERNAL_URL: 'http://ai.test' }, ai });
    const kim = t.network.addUser('kim');
    const token = t.signIn(kim).replace(/^food_at=/, '');
    const browser = await h.launch({ tmpDir: require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'ov-food-')) });
    try {
        const ctx = await browser.newContext();
        const p = await h.openPage(browser, ctx, { width: 390, height: 844 });
        await p.send('Network.setCookie', { name: 'food_at', value: token, url: t.base });
        await p.goto(t.base + '/pantry');
        const pantry = await boxes(p, '.pantry-item');
        assert.ok(pantry.length > 0, 'rendered pantry checkboxes');
        for (const o of pantry) { assert.ok(o.h >= 44, `pantry label ${o.h}`); assert.ok(o.hit, 'pantry label hit'); }
        const before = pantry[0].checked;
        await tap(p, '.pantry-item', 0);
        const afterTap = JSON.parse(await p.evaluate(`JSON.stringify({ checked: document.querySelector('.pantry-item input').checked })`));
        assert.notStrictEqual(afterTap.checked, before, 'pantry checkbox toggles from tap');

        const kinds = await boxes(p, '.pantry-photo-kind label');
        assert.ok(kinds.length >= 2, 'rendered photo-kind labels');
        for (const o of kinds) { assert.ok(o.h >= 44, `photo label ${o.h}`); assert.ok(o.hit, 'photo label hit'); }
        await tap(p, '.pantry-photo-kind label', 1);
        const kindChecked = JSON.parse(await p.evaluate(`JSON.stringify([...document.querySelectorAll('.pantry-photo-kind input')].map((i) => i.checked))`));
        assert.strictEqual(kindChecked[1], true, 'photo kind radio selected by tap');

        const loaded = JSON.parse(await p.evaluate(`(async () => {
            const r = await fetch('/pantry/photo', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ kind: 'shelf', image: ${JSON.stringify(PHOTO)} }).toString() });
            const html = await r.text();
            if (r.ok) {
                document.open(); document.write(html); document.close();
                for (let i = 0; i < 100; i++) {
                    await new Promise((res) => setTimeout(res, 50));
                    const labels = document.querySelectorAll('.pantry-seen label');
                    const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')];
                    if (labels.length >= 2 && sheets.every((l) => { try { return !!(l.sheet && l.sheet.cssRules); } catch { return true; } })) break;
                }
            }
            return JSON.stringify({ status: r.status, length: html.length, seen: document.querySelectorAll('.pantry-seen label').length });
        })()`));
        assert.strictEqual(loaded.status, 200, `confirmation POST status ${loaded.status}`);
        assert.ok(loaded.seen >= 2, `confirmation document rendered ${loaded.seen} Seen labels`);
        const seen = await boxes(p, '.pantry-seen label');
        assert.ok(seen.length >= 2, 'rendered Seen labels');
        for (const o of seen) { assert.ok(o.h >= 44, `seen label height ${o.h}`); assert.ok(o.w >= 44, `seen label width ${o.w}`); assert.ok(o.hit, 'seen label hit'); }
        const seenBefore = seen[0].checked;
        await tap(p, '.pantry-seen label', 0);
        const seenAfter = JSON.parse(await p.evaluate(`JSON.stringify({ checked: document.querySelector('.pantry-seen input').checked })`));
        assert.notStrictEqual(seenAfter.checked, seenBefore, 'seen checkbox toggles from tap');
        await p.close();
        console.log(`pantry-label-tap-chrome: ok pantry=${pantry.length} photo=${kinds.length} seen=${seen.length}`);
    } finally { await browser.close(); await t.close(); }
})().catch((e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); });
