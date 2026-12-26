'use strict';
/**
 * Views on recipes and places (server/render/views.js; the owner, 12-25: "add the views feature to everything else"):
 *   - every library recipe card (the library and the home page) and every place card on /near carries its one ref in
 *     data-ov-view and an empty <span data-ov-view-count> in its meta line, for openvibe-shared/ov-views.js to fill;
 *   - a recipe's page says it is open with data-ov-view-open on <main> and carries the same ref's count in its header;
 *   - a hidden recipe a member of staff still sees carries neither, on the list or on its page;
 *   - the recipe feed hands the same ref to the sites that show it.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { startOsm } = require('./helpers/osm');

const SHOWN = { id: 'lib_shown0001', slug: 'cheap-rice-bowl', title: 'Cheap rice bowl', status: 'published' };
const HIDDEN = { id: 'lib_hidden001', slug: 'hidden-stew', title: 'Hidden stew', status: 'hidden' };

/** Each card of a list: from its opening tag to the next card or the list's end. */
function cards(text, open) {
    const parts = text.split(open).slice(1);
    return parts.map((p) => open + p.slice(0, p.search(/<\/li>/) + 5));
}
const COUNT = '<span class="food-views" data-ov-view-count></span>';

(async () => {
    const osm = await startOsm();
    const t = await boot({ env: { FOOD_NOMINATIM_URL: osm.url, FOOD_OVERPASS_URL: `${osm.url}/api/interpreter` } });
    const boss = t.network.addUser('boss', { role: 'admin' });
    try {
        for (const [i, x] of [SHOWN, HIDDEN].entries()) {
            await t.ctx.s.db.query(`INSERT INTO food_library_recipes (id, slug, title, theme, serves, minutes, ingredients, steps, to_buy, cost, cost_partial, status, created_at)
                VALUES ($1, $2, $3, 'a rice bowl', 2, 20, $4::jsonb, $5::jsonb, $6::jsonb, 3.5, false, $7, $8)`,
            [x.id, x.slug, x.title, JSON.stringify([{ name: 'Rice', amount: '1 cup', food: 'white-rice' }]), JSON.stringify(['Cook it.']),
                JSON.stringify([{ slug: 'white-rice', name: 'White rice', price: 3.5 }]), x.status, `2026-12-2${i}T10:00:00.000Z`]);
        }

        await check('every library recipe card carries its ref and the count place in its meta line', async () => {
            const list = await t.get('/recipes/library');
            assert.strictEqual(list.status, 200, list.text);
            const all = cards(list.text, '<li class="recipe lib-card"');
            assert.strictEqual(all.length, 1, 'a visitor sees only the published recipe');
            assert.ok(all[0].startsWith(`<li class="recipe lib-card" data-ov-view="food:recipe:${SHOWN.id}">`), all[0]);
            assert.match(all[0], new RegExp(`<p class="recipe-meta">[^<]*${COUNT}</p>`), 'the count sits in the meta line');
        });

        await check('a hidden recipe staff still see carries no ref and no count, on the list and its page', async () => {
            const list = await t.get('/recipes/library', { as: boss });
            const all = cards(list.text, '<li class="recipe lib-card"');
            assert.strictEqual(all.length, 2);
            const hidden = all.find((c) => c.includes(HIDDEN.title));
            assert.ok(hidden && !hidden.includes('data-ov-view'), hidden);
            assert.ok(all.find((c) => c.includes(SHOWN.title)).includes(`data-ov-view="food:recipe:${SHOWN.id}"`));
            const page = await t.get(`/recipes/library/${HIDDEN.slug}`, { as: boss });
            assert.strictEqual(page.status, 200);
            assert.ok(!page.text.includes('data-ov-view'), 'no open, no count on a hidden recipe');
            assert.ok(page.text.includes('<main id="main" class="page">'));
        });

        await check('a recipe page says it is open on <main> and shows the same ref\'s count in its header', async () => {
            for (const as of [undefined, boss]) {
                const page = await t.get(`/recipes/library/${SHOWN.slug}`, { as });
                assert.strictEqual(page.status, 200);
                assert.ok(page.text.includes(`<main id="main" class="page" data-ov-view-open="food:recipe:${SHOWN.id}">`), 'the open is on <main>');
                assert.match(page.text, new RegExp(`<p class="recipe-meta">[^<]*<span class="food-views" data-ov-view-count="food:recipe:${SHOWN.id}"></span></p>`));
                assert.ok(!/data-ov-view="/.test(page.text), 'the page counts an open, not an impression of itself');
            }
        });

        await check('the home page\'s recipe cards carry the same ref and the count place', async () => {
            const home = await t.get('/');
            assert.strictEqual(home.status, 200);
            const all = cards(home.text, `<li data-ov-view="food:recipe:`);
            assert.strictEqual(all.length, 1, 'one card, for the published recipe');
            assert.ok(all[0].includes(`data-ov-view="food:recipe:${SHOWN.id}"`) && all[0].includes(`/recipes/library/${SHOWN.slug}`));
            assert.match(all[0], new RegExp(`<span class="hc-sub">[^<]*${COUNT}</span>`));
            assert.ok(!home.text.includes(HIDDEN.id));
        });

        await check('the recipe feed hands other sites the same ref; a hidden one is not in it', async () => {
            const feed = (await t.get('/recipes/library.json')).json().recipes;
            assert.deepStrictEqual(feed.map((x) => [x.slug, x.view_ref]), [[SHOWN.slug, `food:recipe:${SHOWN.id}`]]);
        });

        await check('every place card on /near carries its OpenStreetMap ref and the count place', async () => {
            for (const kind of ['foodbank', 'grocery']) {
                const page = await t.get(`/near?lat=39.78&lon=-89.65&kind=${kind}`);
                assert.strictEqual(page.status, 200, page.text);
                const all = cards(page.text, '<li class="place"');
                assert.ok(all.length >= 3, `${kind}: ${all.length}`);
                for (const c of all) {
                    const id = /^<li class="place" id="(osm-(?:node|way)-\d+)"/.exec(c);
                    assert.ok(id, c);
                    assert.ok(c.startsWith(`<li class="place" id="${id[1]}" data-ov-view="food:place:${id[1]}">`), c);
                    assert.ok(c.includes(`km away${COUNT}`), 'the count stands right after the distance, before a long address wraps');
                }
            }
        });
    } finally {
        await t.close();
        await osm.close();
    }
    done();
})();
