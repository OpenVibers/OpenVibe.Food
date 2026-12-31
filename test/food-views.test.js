'use strict';
/**
 * Views on the food list (server/render/views.js foodRef; the owner, 12-25: "add the views feature to everything else"):
 *   - every item of /foods (the whole list, one group, a search) carries data-ov-view="food:food:<slug>" on the link
 *     that names it in its row, for openvibe-shared/ov-views.js to count an impression;
 *   - the home page's food cards carry the same ref on the card itself;
 *   - a food's page says it is open with data-ov-view-open on <main> and shows the same ref's count in its header
 *     (no impression of itself);
 *   - an unknown food carries no mark.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const foods = require('../server/food/foods');
const views = require('../server/render/views');

const SLUG = 'eggs-dozen';
/** Every food link on a page with the mark it carries, in the order the page has them. */
function links(text) {
    return [...text.matchAll(/<a href="\/foods\/([a-z0-9-]+)"([^>]*)>/g)].map((m) => ({ slug: m[1], attrs: m[2] }));
}
const marked = (slug) => ` data-ov-view="food:food:${slug}"`;

(async () => {
    const t = await boot();
    const person = t.network.addUser('eater', { role: 'member' });
    try {
        await check('every item of /foods carries its food:food:<slug> mark, for an anon and for a signed-in person', async () => {
            for (const as of [undefined, person]) {
                for (const [path, expected] of [['/foods', foods.listFoods({})], ['/foods?group=protein', foods.listFoods({ group: 'protein' })], ['/foods?q=bean', foods.listFoods({ q: 'bean' })]]) {
                    const r = await t.get(path, { as });
                    assert.strictEqual(r.status, 200, r.text);
                    const all = links(r.text);
                    assert.strictEqual(all.length, expected.length, `${path}: one link a food`);
                    assert.deepStrictEqual(all.map((x) => x.slug), expected.map((f) => f.slug), path);
                    for (const x of all) assert.ok(x.attrs.includes(marked(x.slug)), `${path}: ${x.slug} carries no mark: ${x.attrs}`);
                    assert.strictEqual(r.text.split('data-ov-view=').length - 1, expected.length, `${path}: one mark an item`);
                    assert.ok(!r.text.includes('data-ov-view-count'), `${path}: a list item shows no number`);
                }
            }
        });

        await check('the home page\'s food cards carry the same ref on the card', async () => {
            const r = await t.get('/');
            assert.strictEqual(r.status, 200, r.text);
            const all = links(r.text);
            assert.ok(all.length >= 8, `${all.length} food cards`);
            for (const x of all) {
                const card = r.text.slice(Math.max(0, r.text.indexOf(`<a href="/foods/${x.slug}"`) - 80), r.text.indexOf(`<a href="/foods/${x.slug}"`));
                assert.ok(card.endsWith(`<li${marked(x.slug)}>`), `${x.slug}: the card carries the mark: ${card}`);
                assert.ok(foods.getFood(x.slug), x.slug);
            }
            assert.strictEqual(r.text.split('data-ov-view="food:food:').length - 1, all.length, 'one mark a card');
        });

        await check('a food page says it is open on <main> and shows the same ref\'s count in its header', async () => {
            for (const as of [undefined, person]) {
                const r = await t.get(`/foods/${SLUG}`, { as });
                assert.strictEqual(r.status, 200, r.text);
                assert.ok(r.text.includes(`<main id="main" class="page" data-ov-view-open="food:food:${SLUG}">`), 'the open is on <main>');
                assert.match(r.text, new RegExp(`<p class="muted">[^<]*<span class="food-views" data-ov-view-count="food:food:${SLUG}"></span></p>`), 'the count ends the header line');
                assert.ok(!/data-ov-view="/.test(r.text), 'the page counts an open, not an impression of itself');
                assert.strictEqual(r.text.split('data-ov-view-count').length - 1, 1, 'one count on the page');
            }
        });

        await check('an unknown food carries no views mark', async () => {
            const r = await t.get('/foods/no-such-food');
            assert.strictEqual(r.status, 404);
            assert.ok(!r.text.includes('data-ov-view'), r.text);
        });

        await check('foodRef takes only a food slug', async () => {
            assert.strictEqual(views.foodRef(foods.getFood(SLUG)), `food:food:${SLUG}`);
            for (const f of [null, {}, { slug: '' }, { slug: 'a b' }, { slug: 'x"><script>' }, { slug: '-x' }]) assert.strictEqual(views.foodRef(f), null, JSON.stringify(f));
        });
    } finally {
        await t.close();
    }
    done();
})();
