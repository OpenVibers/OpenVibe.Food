'use strict';
/**
 * Views on food boxes (server/render/views.js boxRef; the owner, 12-25: "add the views feature to everything else"):
 *   - every row of /boxes (each kind, a diet, a search) carries data-ov-view="food:box:<slug>" and an empty
 *     <span data-ov-view-count> after its facts, for openvibe-shared/ov-views.js to fill;
 *   - a box's page says it is open with data-ov-view-open on <main>, shows the same ref's count in its header, and its
 *     "More …" rows carry their own refs (never the page's own: the page counts an open, not an impression of itself);
 *   - the compare page and an unknown box carry no mark.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const boxes = require('../server/food/boxes');

const COUNT = '<span class="food-views" data-ov-view-count></span>';
/** Each row of a kit list: from its opening tag to its </li>. */
const rows = (text) => text.split('<li class="ovk-row"').slice(1).map((p) => `<li class="ovk-row"${p.slice(0, p.indexOf('</li>') + 5)}`);
const slugOf = (row) => (/<a href="\/boxes\/([a-z0-9-]+)"/.exec(row) || [])[1];

(async () => {
    const t = await boot();
    try {
        await check('every box row on /boxes carries its ref and the count place after its facts', async () => {
            for (const path of ['/boxes', '/boxes?kind=meat', '/boxes?diet=keto', '/boxes?q=coffee']) {
                const r = await t.get(path);
                assert.strictEqual(r.status, 200, r.text);
                const all = rows(r.text);
                assert.ok(all.length >= 1, path);
                if (path === '/boxes') assert.strictEqual(all.length, boxes.list({}).length, 'one row a box');
                for (const row of all) {
                    const slug = slugOf(row);
                    assert.ok(slug && boxes.get(slug), row);
                    assert.ok(row.startsWith(`<li class="ovk-row" data-ov-view="food:box:${slug}">`), row);
                    assert.ok(row.includes(`<span class="ovk-row-sub"><span>`) && row.includes(`${COUNT}</span>`), `${path}: the count ends the facts line: ${row}`);
                    assert.strictEqual(row.split('data-ov-view-count').length, 2, 'one count a row');
                }
            }
        });

        await check('a box page says it is open on <main> and shows its count in the header', async () => {
            for (const path of ['/boxes/everyplate', '/boxes/everyplate?people=4&meals=3']) {
                const r = await t.get(path);
                assert.strictEqual(r.status, 200);
                assert.ok(r.text.includes('<main id="main" class="page" data-ov-view-open="food:box:everyplate">'), 'the open is on <main>');
                assert.match(r.text, /<p class="ovk-sub">[^<]*<a href="https:\/\/www\.everyplate\.com\/" [^>]*>everyplate\.com<\/a><span class="food-views" data-ov-view-count="food:box:everyplate"><\/span><\/p>/);
                assert.ok(!r.text.includes('data-ov-view="food:box:everyplate"'), 'no impression of the page\'s own box');
                const more = rows(r.text);
                assert.ok(more.length >= 1, 'the "More …" rows');
                for (const row of more) assert.ok(row.startsWith(`<li class="ovk-row" data-ov-view="food:box:${slugOf(row)}">`) && row.includes(COUNT), row);
            }
        });

        await check('the compare page and an unknown box carry no views mark', async () => {
            const cmp = await t.get('/boxes/compare?b=everyplate,hellofresh');
            assert.strictEqual(cmp.status, 200);
            assert.ok(!cmp.text.includes('data-ov-view'), 'a comparison is not one box');
            const none = await t.get('/boxes/no-such-box');
            assert.strictEqual(none.status, 404);
            assert.ok(!none.text.includes('data-ov-view'));
        });

        await check('boxRef takes only a box slug', async () => {
            const views = require('../server/render/views');
            assert.strictEqual(views.boxRef(boxes.get('everyplate')), 'food:box:everyplate');
            for (const b of [null, {}, { slug: '' }, { slug: 'a b' }, { slug: 'x"><script>' }, { slug: '-x' }]) assert.strictEqual(views.boxRef(b), null, JSON.stringify(b));
        });
    } finally {
        await t.close();
    }
    done();
})();
