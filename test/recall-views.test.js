'use strict';
/**
 * Views on recalls (server/render/views.js, server/http/recall-pages.js, server/http/pages.js; the one view system,
 * openvibe-shared/ov-views.js with OpenVibe.Media's store):
 *   - every recall card on /recalls and in the home page's recall block carries its one ref,
 *     data-ov-view="food:recall:<number>", and an empty count place in its meta line, for ov-views.js to fill;
 *   - /recalls/:number says it is open with data-ov-view-open on <main> and carries the same ref's count in its
 *     header, and no impression of itself;
 *   - anything that is not one of Food's recall numbers gets no ref, and a page for a recall that is not here
 *     carries neither an open nor a count;
 *   - anons and a signed-in person see the same marks (they are public; nothing here belongs to a person).
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const views = require('../server/render/views');

const COUNT = '<span class="food-views" data-ov-view-count></span>';
const NUMBERS = ['F-0001-2027', 'F-0002-2027'];

const row = (n) => ({
    recall_number: `F-${String(n).padStart(4, '0')}-2027`, item_id: `itm_${n}`, revision: 1,
    product: `Frozen pepperoni pizza ${n}, Net Weight 17 oz, UPC 6 66186 27762 ${n}`, reason: `Undeclared milk (${n}).`,
    firm: `Firm ${n}`, classification: n === 1 ? 'Class I' : 'Class II', status: 'Ongoing', state: 'OH',
    distribution: 'KY, OH', voluntary: 'Voluntary: Firm initiated', initiated_on: '2026-10-01',
    reported_on: `2026-10-1${n}`, retrieved_at: '2026-10-22T10:00:00.000Z',
});

/** Each card of a list: from its opening tag to the card's end. */
function cards(text, open) {
    const parts = text.split(open).slice(1);
    return parts.map((p) => open + p.slice(0, p.search(/<\/li>/) + 5));
}

(async () => {
    const t = await boot();
    const member = t.network.addUser('member');
    try {
        for (const n of [1, 2]) {
            const r = row(n);
            const cols = Object.keys(r);
            await t.ctx.s.db.query(`INSERT INTO food_recalls (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
                cols.map((c) => r[c]));
        }

        await check('every recall card on /recalls carries its one ref and the count place in its head line', async () => {
            for (const as of [undefined, member]) {
                const list = await t.get('/recalls', { as });
                assert.strictEqual(list.status, 200, list.text);
                const all = cards(list.text, '<li class="recall"');
                assert.strictEqual(all.length, 2, all.length);
                for (const number of NUMBERS) {
                    const card = all.find((c) => c.includes(`/recalls/${number}`));
                    assert.ok(card, number);
                    assert.ok(card.startsWith(`<li class="recall" data-ov-view="food:recall:${number}">`), card.slice(0, 120));
                    const head = /<p class="recall-head">([\s\S]*?)<\/p>/.exec(card);
                    assert.ok(head && head[1].includes(COUNT) && head[1].includes('Reported '), 'the count sits in the head line, with the date');
                }
            }
        });

        await check('the home page\'s recall cards carry the same ref and the count place', async () => {
            const home = await t.get('/');
            assert.strictEqual(home.status, 200);
            const all = cards(home.text, '<li data-ov-view="food:recall:');
            assert.strictEqual(all.length, 2, 'one card for each of the two recalls');
            for (const number of NUMBERS) {
                const card = all.find((c) => c.includes(`data-ov-view="food:recall:${number}"`));
                assert.ok(card && card.includes(`/recalls/${number}`), number);
                assert.match(card, new RegExp(`<span class="hc-sub">[^<]*${COUNT}</span>`), 'the count sits in the card\'s meta line');
            }
        });

        await check('a recall page says it is open on <main> and shows the same ref\'s count in its header', async () => {
            for (const as of [undefined, member]) {
                const page = await t.get('/recalls/F-0001-2027', { as });
                assert.strictEqual(page.status, 200, page.text);
                assert.ok(page.text.includes('<main id="main" class="page" data-ov-view-open="food:recall:F-0001-2027">'), 'the open is on <main>');
                assert.match(page.text, new RegExp('<p class="recall-head">[^<]*(?:<[^>]*>[^<]*)*<span class="food-views" data-ov-view-count="food:recall:F-0001-2027"></span></p>'));
                assert.ok(!/data-ov-view="/.test(page.text), 'the page counts an open, not an impression of itself');
            }
        });

        await check('anything that is not a recall number gets no ref, and a recall that is not here gets no open and no count', async () => {
            assert.strictEqual(views.recallRef({ recall_number: 'F-0001-2027' }), 'food:recall:F-0001-2027');
            for (const bad of [null, undefined, {}, { recall_number: '' }, { recall_number: 'javascript:alert(1)' }, { recall_number: 'F-0001-2027"><script>' }]) {
                assert.strictEqual(views.recallRef(bad), null, JSON.stringify(bad));
            }
            for (const path of ['/recalls/F-9999-2027', '/recalls/not-a-number']) {
                const page = await t.get(path);
                assert.strictEqual(page.status, 404, path);
                assert.ok(!page.text.includes('data-ov-view'), `${path}: no open, no count`);
            }
        });
    } finally {
        await t.close();
    }
    done();
})();
