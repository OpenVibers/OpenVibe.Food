'use strict';
/**
 * The boxes API hands other sites and the agent layer the same views ref the box's own page counts under
 * (server/food/boxes.js toWire, the one ref in server/render/views.js boxRef):
 *   - every box in GET /api/v1/boxes carries view_ref, and it is the very ref its row on /boxes writes in data-ov-view;
 *   - the one box in GET /api/v1/boxes/:slug carries the ref its page opens with (data-ov-view-open on <main>);
 *   - the filtered lists carry it too, and the ref is never a number or a count of Food's own.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const boxes = require('../server/food/boxes');
const views = require('../server/render/views');

(async () => {
    const t = await boot();
    try {
        await check('every box in the list carries the ref its row on /boxes carries', async () => {
            const list = (await t.get('/api/v1/boxes')).json().boxes;
            const page = (await t.get('/boxes')).text;
            assert.strictEqual(list.length, boxes.list({}).length, 'the API lists every box');
            for (const b of list) {
                assert.strictEqual(b.view_ref, `food:box:${b.slug}`, b.slug);
                assert.strictEqual(b.view_ref, views.boxRef(boxes.get(b.slug)), 'the one ref, from server/render/views.js');
                assert.ok(page.includes(`<li class="ovk-row" data-ov-view="${b.view_ref}">`), `${b.slug}: the row counts under the ref the API hands out`);
            }
        });

        await check('one box carries the ref its own page opens with', async () => {
            const one = (await t.get('/api/v1/boxes/everyplate')).json().box;
            assert.strictEqual(one.view_ref, 'food:box:everyplate');
            const page = (await t.get('/boxes/everyplate')).text;
            assert.ok(page.includes(`<main id="main" class="page" data-ov-view-open="${one.view_ref}">`), 'the page counts an open under the same ref');
        });

        await check('a filtered list carries it too, and a box carries no count of its own', async () => {
            const pets = (await t.get('/api/v1/boxes?kind=pets')).json().boxes;
            assert.ok(pets.length >= 3 && pets.every((b) => b.view_ref === `food:box:${b.slug}`));
            for (const b of pets) {
                assert.ok(!('views' in b) && !('view_count' in b), `${b.slug}: the ref, never a number kept here`);
            }
        });
    } finally {
        await t.close();
    }
    done();
})();
