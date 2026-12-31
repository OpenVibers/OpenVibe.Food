'use strict';
/**
 * The boxes side by side carry their views marks (/boxes/compare, server/http/box-pages.js): a reader comparing
 * boxes sees each box's engagement, as the directory's rows show it.
 *   - every column head of a picked box carries data-ov-view="food:box:<slug>" and one count place after its name and
 *     its way out, for openvibe-shared/ov-views.js to fill;
 *   - the corner cell, the pick form and an empty comparison carry no mark, and the page opens no box;
 *   - a slug in the query that is not a box adds no column and no mark: nothing in the query reaches a ref.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const boxes = require('../server/food/boxes');

const COUNT = '<span class="food-views" data-ov-view-count></span>';
/** Each column head of the table: from its opening tag to its </th> (the first one is the corner, "Fact"). */
const heads = (text) => [...text.matchAll(/<th scope="col"[^>]*>[\s\S]*?<\/th>/g)].map((m) => m[0]);
const marks = (text) => [...text.matchAll(/data-ov-view="[^"]*"/g)].map((m) => m[0]);

(async () => {
    const t = await boot();
    try {
        await check('every column head on /boxes/compare carries its box ref and one count place after its name and its way out', async () => {
            for (const path of ['/boxes/compare?b=everyplate,hellofresh', '/boxes/compare?b=everyplate']) {
                const r = await t.get(path);
                assert.strictEqual(r.status, 200, r.text);
                const picked = path.split('b=')[1].split(',');
                const hs = heads(r.text);
                assert.strictEqual(hs.length, picked.length + 1, `the corner and one head a box: ${path}`);
                assert.ok(!hs[0].includes('data-ov-view'), `the corner names no box: ${hs[0]}`);
                for (const [i, slug] of picked.entries()) {
                    const h = hs[i + 1];
                    const box = boxes.get(slug);
                    assert.ok(box, slug);
                    assert.ok(h.startsWith(`<th scope="col" data-ov-view="food:box:${slug}">`), h);
                    const name = h.indexOf(`<a href="/boxes/${slug}">${box.name}</a>`);
                    const count = h.indexOf(COUNT);
                    const out = h.indexOf(`aria-label="Take ${box.name} out"`);
                    assert.ok(name >= 0 && out > name && count > out, `the count follows the name and the way out: ${h}`);
                    assert.strictEqual(h.split('data-ov-view-count').length, 2, 'one count a head');
                    assert.ok(!h.includes('data-ov-view-count="'), 'the place takes its ref from the head it stands in');
                }
                assert.deepStrictEqual(marks(r.text), picked.map((slug) => `data-ov-view="food:box:${slug}"`), 'one mark a box and no other');
                assert.ok(!r.text.includes('data-ov-view-open'), 'a comparison opens no box');
            }
        });

        await check('four boxes at most, each with its own mark', async () => {
            const five = boxes.list({}).slice(0, 5).map((b) => b.slug);
            const r = await t.get(`/boxes/compare?b=${five.join(',')}`);
            assert.strictEqual(r.status, 200);
            assert.strictEqual(heads(r.text).length, 5, 'the corner and four boxes');
            assert.deepStrictEqual(marks(r.text), five.slice(0, 4).map((slug) => `data-ov-view="food:box:${slug}"`));
        });

        await check('a slug that is not a box adds no column and no mark', async () => {
            const r = await t.get('/boxes/compare?b=everyplate,nope,%3Cscript%3E,a%22b,food%3Abox%3Anope');
            assert.strictEqual(r.status, 200);
            assert.strictEqual(heads(r.text).length, 2, 'the corner and EveryPlate');
            assert.deepStrictEqual(marks(r.text), ['data-ov-view="food:box:everyplate"']);
            assert.ok(!r.text.includes('data-ov-view-count="'), 'no place names a ref of its own');
            const none = await t.get('/boxes/compare');
            assert.strictEqual(none.status, 200);
            assert.ok(!none.text.includes('data-ov-view'), 'nothing picked, nothing marked');
        });
    } finally {
        await t.close();
    }
    done();
})();
