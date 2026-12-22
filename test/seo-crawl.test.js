'use strict';
/**
 * Crawl discovery and Markdown twins for the pages that now carry seo-types descriptions: all 38 box details,
 * checked recipes, complete recalls and the static/food pages are in both /sitemap.xml and /llms-full.txt;
 * box/recall HTML and HTTP Link headers name the same working twins (GET/HEAD, named, query and Accept forms),
 * while noindex/missing pages stay out of both catalogs and serve no named twin. A failed recall or recipe lookup
 * never turns discovery into a 500, and a long recall history cannot crowd checked recipes out of llms-full.txt.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const seoPages = require('../server/seo-pages');
const { FOODS } = require('../server/food/foods');
const { BOXES, priceLine } = require('../server/food/boxes');

const RECALL = {
    id: 'itm_crawl_1', source_key: 'openfda-food-enforcement', category: 'food', kind: 'recall', identity: 'F-0001-2027',
    canonical_url: null, title: 'Frozen pepperoni pizza 1, Net Weight 17 oz, UPC 6 66186 27762 1', summary: 'Undeclared milk (1).',
    fields: { recalling_firm: 'Firm 1', classification: 'Class II', status: 'Ongoing', state: 'OH', distribution_pattern: 'KY, OH', voluntary_mandated: 'Voluntary: Firm initiated', recall_initiation_date: '20261001', report_date: '20261014' },
    revision: 1, provenance: { retrieved_at: '2026-10-22T10:00:00.000Z' }, removed: null, change_seq: 1,
};
const LONG_RECALL = {
    ...RECALL, id: 'itm_crawl_3', identity: 'F-0003-2027', change_seq: 2,
    title: 'A very long recall product name with many descriptive words detailing the frozen meal packaging and sizes and lot codes and distribution across many states in the country and more words',
    summary: 'Undeclared milk, egg, wheat, soy, sesame and peanuts; may contain traces of tree nuts.',
};
const RECALL_CONTEXT = 'The company checked the labels and asked each store to send back its records. Several stores had already put the packs on their shelves. ';
const HAZARD_CASES = [
    ['North Shore Organics Pasta Dinner Family Pack', RECALL_CONTEXT.repeat(3) + 'Testing confirmed undeclared peanuts in the sauce.', 'undeclared peanuts'],
    ['Cedar Valley Bread', 'The rolls may contain sesame. ' + RECALL_CONTEXT.repeat(3), 'may contain sesame'],
    ['Harbor Rice Cakes', RECALL_CONTEXT.repeat(2) + 'This lot may contain undeclared milk in the coating after the ingredient sheet from a different batch was used to print the front label for several of the family pack boxes in stores throughout the region.', 'may contain undeclared milk'],
    ['Willow Oat Bites', RECALL_CONTEXT.repeat(3) + 'Stray pieces of wood were found.', 'Stray pieces of wood'],
    ['Harbor Fresh Roasted Pepper Pasta', 'The food was distributed through household retailers as part of a multi-state grocery program. The distribution investigation was launched alongside a routine allergen label review. Testing detected Salmonella in unopened packages. No illnesses have been reported.', 'Testing detected Salmonella'],
    ['Meadow Valley Garden Soup', 'The supplier sold the product in the usual stores across the region through its regular grocery contracts during spring. Small pieces of hard blue plastic were found in the soup. No injuries have been reported.', 'hard blue plastic'],
    ['Pine Orchard Trail Mix', 'Internal testing confirmed the seasoning in the first pouch contains undeclared wheat. A second production line contained undeclared peanuts in the granola pouch. Distribution was limited to the northwest temperate region.', ['undeclared wheat', 'undeclared peanuts']],
    ['Sunset River Noodles', 'The label normally says this product contains milk. Stores followed ordinary handling rules for two months. Testing detected fragments of glass in the affected batch. No injuries have been reported.', 'fragments of glass', ['contains milk']],
    ['Highland Grove Wafers', 'One lot may contain undeclared sesame where the boxes came from a temporary line during a stock and storage check with all distributors, while tests detected undeclared peanuts in another lot after a separate packaging review.', ['may contain undeclared sesame', 'detected undeclared peanuts']],
    ['Silver Brook Soup', RECALL_CONTEXT.repeat(2) + 'No Salmonella was detected in the first lot. A second lot may be contaminated with Listeria. No illnesses have been reported.', 'may be contaminated with Listeria', ['Salmonella', 'No illnesses']],
    ['Deep Lake Crackers', RECALL_CONTEXT.repeat(2) + 'The possible presence of undeclared milk was reported in one lot. A different lot contained undeclared wheat in the topping after the distributor mailed a revised product label.', ['possible presence of undeclared milk', 'undeclared wheat']],
    ['Crown Point Rice', RECALL_CONTEXT.repeat(3) + 'A routine allergen label review was open. Inspectors confirmed glass fragments in sealed packs. Test results also found undeclared wheat.', ['glass fragments', 'undeclared wheat'], ['allergen label review']],
    ['Marsh Creek Stew', RECALL_CONTEXT.repeat(3) + 'Testing confirmed undeclared wheat. Shards of glass were found in the affected packs. No injuries have been reported.', ['undeclared wheat', 'Shards of glass'], ['No injuries']],
    ['Fern Hill Puffs', RECALL_CONTEXT.repeat(3) + 'A routine allergen label review was open. Metal fragments were found in the food. Peanuts were not listed on the package.', ['Metal fragments', 'Peanuts were not listed on the package'], ['allergen label review']],
    ['Pine Ridge Crisps', RECALL_CONTEXT.repeat(3) + 'The package label did not list peanuts. Testing found fragments of metal in the affected lot.', ['did not list peanuts', 'fragments of metal']],
    ['Bay Farm Crackers', RECALL_CONTEXT.repeat(3) + 'Glass and metal fragments were found in the batch. Testing also identified undeclared soy.', ['Glass and metal fragments', 'undeclared soy']],
    ['Cove Grove Soup', RECALL_CONTEXT.repeat(3) + 'Peanuts and milk were not declared on the label. Testing found a metal shard in the package.', ['Peanuts and milk were not declared on the label', 'metal shard']],
    ['Pine Grove Beans', RECALL_CONTEXT.repeat(3) + 'Salmonella cannot be ruled out after the samples from the unopened packages at a number of distribution warehouses were sent out to two local facilities for further testing and notification of all the affected stores.', 'Salmonella cannot be ruled out'],
    ['Valley Farm Rice', RECALL_CONTEXT.repeat(3) + 'Testing could not rule out Salmonella in the dressing.', 'could not rule out Salmonella'],
    ['Blue Spruce Pasta', RECALL_CONTEXT.repeat(3) + 'Salmonella was ruled out after the samples from the unopened packages at a number of distribution warehouses were sent out to two local facilities for further testing and notification of all the affected stores.', 'Salmonella was ruled out'],
    ['Clear Brook Cakes', RECALL_CONTEXT.repeat(3) + 'The investigators ruled out Salmonella in the packages.', 'ruled out Salmonella'],
    ['Red Barn Rolls', RECALL_CONTEXT.repeat(3) + 'Salmonella could not be ruled out; testing confirmed undeclared eggs in another batch.', ['Salmonella could not be ruled out', 'undeclared eggs']],
    ['Valley Elm Flour', RECALL_CONTEXT.repeat(3) + 'Salmonella was ruled out, while testing confirmed fragments of glass in the affected batch.', 'fragments of glass', ['Salmonella']],
    ['Tide Meadow Soup', RECALL_CONTEXT.repeat(3) + "Salmonella can't be ruled out. The quality team also found metal fragments in one sealed container.", ["Salmonella can't be ruled out", 'metal fragments']],
    ['Amber Lake Waffles', RECALL_CONTEXT.repeat(3) + 'No Salmonella or Listeria was detected after the packages from several regions were checked by all the participating stores and sent back in assorted lots for further processing by the team.', 'No Salmonella or Listeria was detected'],
    ['Sunrise Valley Bars', RECALL_CONTEXT.repeat(3) + 'Salmonella was not ruled out after the samples from the unopened packages at a number of distribution warehouses were sent out to two local facilities for further testing and notification of all the affected stores.', 'Salmonella was not ruled out'],
    ['Harbor Bend Rice', RECALL_CONTEXT.repeat(3) + 'The food may contain traces of almonds, walnuts, hazelnuts, pistachios, pecans and sesame. Testing confirmed glass and metal fragments in unopened packs. The label did not list peanuts.', ['glass and metal fragments', 'The label did not list peanuts'], ['may contain traces']],
    ['Stone Mill Crackers', RECALL_CONTEXT.repeat(3) + 'Testing confirmed Salmonella in unopened packages.', 'confirmed Salmonella'],
    // A word between the hazard and its verb keeps the finding: these two must never read alike.
    ['Oak Hill Granola', RECALL_CONTEXT.repeat(3) + 'Salmonella contamination cannot be ruled out. Testing confirmed glass fragments in the affected batch.', ['Salmonella contamination cannot be ruled out', 'glass fragments']],
    ['Oak Ridge Granola', RECALL_CONTEXT.repeat(3) + 'Salmonella contamination was ruled out. Testing confirmed glass fragments in the affected batch.', 'glass fragments', ['Salmonella']],
    // The “No” of a finished clause does not negate the confirmed finding after “and”.
    ['Elm Creek Bars', RECALL_CONTEXT.repeat(3) + 'No injuries were reported and inspectors found metal fragments. Testing confirmed undeclared peanuts.', ['metal fragments', 'undeclared peanuts'], ['No injuries']],
    // An allergen the package does not list, named in a relative clause.
    ['Elm Grove Bars', RECALL_CONTEXT.repeat(3) + 'The product contains peanuts, which are not listed on the package. Testing confirmed metal fragments in the affected lot.', ['peanuts, which are not listed on the package', 'metal fragments']],
    ['Fixture Glass A', RECALL_CONTEXT.repeat(3) + 'The label review found no discrepancy and inspectors found glass fragments. Testing confirmed peanuts not listed on the package.', ['glass fragments', 'peanuts not listed on the package'], ['no discrepancy'], 'label-review-clause-keeps-confirmed-fragments'],
    ['Fixture Glass B', RECALL_CONTEXT.repeat(3) + 'Testing confirmed peanuts not listed on the package. The label review found no discrepancy and the inspectors later confirmed fragments of glass.', ['peanuts not listed on the package', 'fragments of glass'], ['no discrepancy'], 'label-review-clause-keeps-confirmed-fragments'],
    ['Fixture Glass C', RECALL_CONTEXT.repeat(3) + 'The label review found no glass fragments and tests identified peanuts not listed on the package.', 'peanuts not listed on the package', ['glass fragments'], 'label-review-clause-keeps-confirmed-fragments'],
    ['Fixture Glass D', RECALL_CONTEXT.repeat(3) + 'The label review found no discrepancy and a separate inspection identified shards of glass. Testing confirmed peanuts not listed on the package.', ['shards of glass', 'peanuts not listed on the package'], ['no discrepancy'], 'label-review-clause-keeps-confirmed-fragments'],
    ['Fixture Glass E', RECALL_CONTEXT.repeat(3) + 'The label review found no discrepancy and investigators may have found glass fragments. Testing confirmed peanuts not listed on the package.', ['may have found glass fragments', 'peanuts not listed on the package'], ['no discrepancy'], 'label-review-clause-keeps-confirmed-fragments'],
    ['Fixture Glass F', RECALL_CONTEXT.repeat(3) + 'The label review found no discrepancy and inspectors did not find glass fragments. Testing confirmed peanuts not listed on the package.', 'peanuts not listed on the package', ['glass fragments'], 'label-review-clause-keeps-confirmed-fragments'],
    ['Fixture Status A', RECALL_CONTEXT.repeat(3) + 'Salmonella has not yet been ruled out after the sealed packs were brought to a second facility for examination. Testing confirmed metal fragments.', ['Salmonella has not yet been ruled out', 'metal fragments'], [], 'qualified-status-parity'],
    ['Fixture Status B', RECALL_CONTEXT.repeat(3) + 'Salmonella cannot be definitively ruled out after the sealed packs were brought to a second facility for examination. Testing confirmed metal fragments.', ['Salmonella cannot be definitively ruled out', 'metal fragments'], [], 'qualified-status-parity'],
    ['Fixture Status C', RECALL_CONTEXT.repeat(3) + 'Testing confirmed glass fragments. Salmonella contamination could not yet be conclusively ruled out after further review.', ['glass fragments', 'Salmonella contamination could not yet be conclusively ruled out'], [], 'qualified-status-parity'],
    ['Fixture Status D', RECALL_CONTEXT.repeat(3) + 'The investigators could not definitively rule out Salmonella in the unopened packs. Testing found metal fragments.', ['could not definitively rule out Salmonella', 'metal fragments'], [], 'qualified-status-parity'],
    ['Fixture Status E', RECALL_CONTEXT.repeat(3) + 'Salmonella has yet to be ruled out. Testing confirmed metal fragments.', ['Salmonella has yet to be ruled out', 'metal fragments'], [], 'qualified-status-parity'],
    ['Fixture Status F', RECALL_CONTEXT.repeat(3) + 'Salmonella was not conclusively ruled out after further review. Testing confirmed metal fragments.', ['Salmonella was not conclusively ruled out', 'metal fragments'], [], 'qualified-status-parity'],
    ['Fixture Status G', RECALL_CONTEXT.repeat(3) + 'Salmonella was definitively ruled out after further review. Testing confirmed metal fragments.', 'metal fragments', ['Salmonella'], 'qualified-status-parity'],
    ['Fixture Status H', RECALL_CONTEXT.repeat(3) + 'Salmonella was conclusively ruled out after the unopened packages from six warehouses were sent to several different facilities for a series of separate examinations to verify the label and its distribution.', 'Salmonella was conclusively ruled out', [], 'qualified-status-parity'],
    ['Fixture Status I', RECALL_CONTEXT.repeat(3) + 'Inspectors found Salmonella in the unopened packs. Testing confirmed metal fragments.', ['found Salmonella', 'metal fragments'], ['ruled out'], 'qualified-status-parity'],
    ['Fixture Status J', RECALL_CONTEXT.repeat(3) + 'Salmonella may be ruled out after the laboratory reviews the unopened packs. Testing confirmed metal fragments.', ['Salmonella may be ruled out', 'metal fragments'], [], 'qualified-status-parity'],
].map(([product, summary, hazard, excluded = [], testName], i) => ({
    ...RECALL, id: `itm_crawl_hazard_${i}`, identity: `F-${String(i + 10).padStart(4, '0')}-2027`, change_seq: i + 3,
    title: 'Large pack: ' + product + ' with four wrapped portions and a long label about weight, size and style',
    summary, product, hazards: [].concat(hazard), excluded, testName,
}));
const recipe = (slug, title, reviewed = true) => ({
    id: `lib_${slug}`, slug, title, theme: 'a one-pot dinner for four', serves: 4, minutes: 25,
    ingredients: [{ name: 'Rice', amount: '2 cups', food: 'white-rice' }], steps: ['Cook it.'], notes: null,
    to_buy: [{ slug: 'white-rice', name: 'Long Grain White Rice (2 lb)', price: 1.25 }], cost: 1.25, cost_partial: false,
    status: 'published', reviewed_by: reviewed ? 'usr_test' : null, reviewed_at: reviewed ? '2026-12-20T00:00:00.000Z' : null,
    created_at: '2026-12-19T00:00:00.000Z',
});
async function insertRecipe(t, r) {
    await t.ctx.s.db.query(`INSERT INTO food_library_recipes (id, slug, title, theme, serves, minutes, ingredients, steps, notes, to_buy, cost, cost_partial, status, reviewed_by, reviewed_at, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10::jsonb, $11, $12, $13, $14, $15, $16)`,
    [r.id, r.slug, r.title, r.theme, r.serves, r.minutes, JSON.stringify(r.ingredients), JSON.stringify(r.steps), r.notes, JSON.stringify(r.to_buy), r.cost, r.cost_partial, r.status, r.reviewed_by, r.reviewed_at, r.created_at]);
}
const hasAlt = (html) => /<link\b[^>]*rel=["']alternate["'][^>]*type=["']text\/markdown["']|<link\b[^>]*type=["']text\/markdown["'][^>]*rel=["']alternate["']/i.test(html);

(async () => {
    const items = [RECALL, LONG_RECALL, ...HAZARD_CASES];
    const source = { async listItems() { return { items, next_after: items.length, more: false, sources: {} }; } };
    const t = await boot({ recallSource: source });
    try {
        await t.ctx.recalls.pull();
        await insertRecipe(t, recipe('beans-and-rice', 'Beans and Rice', true));
        await insertRecipe(t, recipe('draft-stew', 'Draft stew', false));
        await t.ctx.s.db.query(`INSERT INTO food_recalls (item_id, revision, recall_number, product, reason, firm, classification, status, state, distribution, voluntary, initiated_on, reported_on, retrieved_at)
            VALUES ('itm_short', 1, 'F-0002-2027', 'Pizza', 'Milk', 'Firm 2', 'Class II', 'Ongoing', 'OH', 'OH', 'Voluntary', '2026-10-01', '2026-10-14', '2026-10-22T10:00:00.000Z')`);

        await check('both catalogs include all 38 box details, foods, checked recipes and complete recalls with their facts', async () => {
            const map = await t.get('/sitemap.xml');
            const full = await t.get('/llms-full.txt');
            assert.strictEqual(map.status, 200);
            assert.strictEqual(full.status, 200);
            assert.strictEqual(BOXES.length, 38);
            for (const b of BOXES) {
                assert.ok(map.text.includes(`/boxes/${b.slug}</loc>`), `sitemap has box ${b.slug}`);
                assert.ok(full.text.includes(`https://openvibe.food/boxes/${b.slug}\n`), `llms-full has box ${b.slug}`);
                assert.ok(full.text.includes(b.name), `llms-full names box ${b.slug}`);
                const price = b.price ? priceLine(b.price) : null;
                if (price) assert.ok(full.text.includes(price), `llms-full carries ${b.slug}'s stated price ${price}`);
            }
            for (const f of FOODS) {
                assert.ok(map.text.includes(`/foods/${f.slug}</loc>`), `sitemap has food ${f.slug}`);
                assert.ok(full.text.includes(`$${Number(f.price).toFixed(2)} to $${Number(f.price_max).toFixed(2)} a pack`), `llms-full keeps ${f.slug}'s price band`);
            }
            assert.ok(map.text.includes('/recipes/library/beans-and-rice</loc>'), 'reviewed recipe is in the sitemap');
            assert.ok(!map.text.includes('/recipes/library/draft-stew</loc>'), 'unreviewed recipe is not in the sitemap');
            assert.ok(full.text.includes('Beans and Rice') && full.text.includes('About 25 min') && full.text.includes('$1.25 to buy'), 'llms-full keeps the checked recipe cost and time');
            assert.ok(!full.text.includes('/recipes/library/draft-stew'), 'llms-full omits unreviewed recipes');
            assert.ok(map.text.includes('/recalls/F-0001-2027</loc>'), 'complete recall is in the sitemap');
            assert.ok(full.text.includes('Frozen pepperoni pizza 1') && full.text.includes('Undeclared milk (1)'), 'llms-full keeps the recall product name and reason');
            assert.ok(full.text.includes('A very long recall product name') && full.text.includes('Undeclared milk, egg, wheat, soy, sesame and peanuts; may contain traces of tree nuts.'), 'llms-full keeps a long recall name and its actual reason');
            assert.ok(!map.text.includes('/recalls/F-0002-2027</loc>'), 'incomplete recall is not in the sitemap');
            assert.ok(!full.text.includes('/recalls/F-0002-2027'), 'llms-full omits incomplete recalls');
            for (const excluded of ['/boxes/compare</loc>', '/boxes/everyplate?people=4</loc>', '/recalls?class=Class+II</loc>']) {
                assert.ok(!map.text.includes(excluded), `sitemap excludes ${excluded}`);
            }
        });

        await check('box and recall HTML, Link headers and Markdown twins agree for eligible and excluded pages', async () => {
            const eligible = ['/boxes', '/boxes/everyplate', '/recalls', '/recalls/F-0001-2027', '/foods/canned-beans', '/recipes/library/beans-and-rice', '/recipes', '/recipes/library', '/recipes/library/draft-stew'];
            for (const p of eligible) {
                const html = await t.get(p);
                assert.strictEqual(html.status, 200, `${p} HTML`);
                assert.ok(hasAlt(html.text), `${p} HTML names its Markdown alternate`);
                assert.match(html.headers.get('link') || '', /rel="alternate"; type="text\/markdown"/, `${p} Link header`);
                const named = await t.get(`${p}.md`);
                assert.strictEqual(named.status, 200, `${p}.md`);
                assert.match(named.headers.get('content-type') || '', /^text\/markdown/);
                assert.match(named.text, /^---\ntitle:/);
                const headed = await t.get(`${p}.md`, { method: 'HEAD' });
                assert.strictEqual(headed.status, 200, `HEAD ${p}.md`);
                assert.strictEqual(headed.text, '', 'HEAD has no Markdown body');
                assert.match(headed.headers.get('content-type') || '', /^text\/markdown/);
                const format = await t.get(`${p}${p.includes('?') ? '&' : '?'}format=markdown`);
                assert.strictEqual(format.status, 200, `${p} format=markdown`);
                assert.match(format.headers.get('content-type') || '', /^text\/markdown/);
                const accept = await t.get(p, { headers: { accept: 'text/markdown' } });
                assert.strictEqual(accept.status, 200, `${p} Accept markdown`);
                assert.match(accept.headers.get('content-type') || '', /^text\/markdown/);
            }
            for (const p of ['/recipes', '/recipes/library', '/recipes/library/draft-stew']) {
                const html = await t.get(p);
                assert.match(html.text, /<meta name="robots" content="noindex/, `${p} stays noindex`);
                assert.match(html.headers.get('x-robots-tag') || '', /noindex/, `${p} HTML carries noindex header`);
                for (const [label, url, opts] of [
                    ['named', `${p}.md`, {}],
                    ['query', `${p}?format=markdown`, {}],
                    ['accept', p, { headers: { accept: 'text/markdown' } }],
                ]) {
                    const got = await t.get(url, opts);
                    const head = await t.get(url, { ...opts, method: 'HEAD' });
                    assert.match(got.headers.get('x-robots-tag') || '', /noindex/, `${p} ${label} GET noindex header`);
                    assert.match(head.headers.get('x-robots-tag') || '', /noindex/, `${p} ${label} HEAD noindex header`);
                }
            }
            const reviewedTwin = await t.get('/recipes/library/beans-and-rice.md');
            assert.strictEqual(reviewedTwin.status, 200);
            assert.ok(!/noindex/.test(reviewedTwin.headers.get('x-robots-tag') || ''), 'reviewed recipe twin stays indexable');
            const libraryLine = (await t.get('/llms.txt')).text.split('\n').find((line) => line.includes('/recipes/library'));
            assert.ok(libraryLine && libraryLine.includes('https://openvibe.food/recipes/library.md'), 'llms.txt names the working Library twin');
            assert.strictEqual((await t.get('/recipes/library.md')).status, 200, 'the Library twin llms.txt advertises works');
            // Eligible query twins keep the filtered page while excluded/noindex query views have no alternate or twin.
            const kindHtml = await t.get('/boxes?kind=meat');
            const kindAlt = /<link\b[^>]*rel="alternate"[^>]*type="text\/markdown"[^>]*href="([^"]+)"/.exec(kindHtml.text);
            assert.strictEqual(kindAlt && kindAlt[1], 'https://openvibe.food/boxes.md?kind=meat', 'filtered box HTML names the filtered twin');
            assert.match(kindHtml.headers.get('link') || '', /<https:\/\/openvibe\.food\/boxes\.md\?kind=meat>; rel="alternate"; type="text\/markdown"/, 'filtered box HTTP Link names the filtered view');
            const kindTwin = await t.get('/boxes.md?kind=meat');
            assert.strictEqual(kindTwin.status, 200);
            assert.ok(kindTwin.text.includes('ButcherBox') && !kindTwin.text.includes('EveryPlate'), 'filtered twin renders the filtered view');
            const slash = await t.get('/boxes/everyplate/');
            assert.strictEqual(slash.status, 200);
            assert.ok(hasAlt(slash.text), 'trailing-slash box HTML keeps its alternate');
            assert.match(slash.headers.get('link') || '', /<https:\/\/openvibe\.food\/boxes\/everyplate\.md>; rel="alternate"/, 'trailing-slash box Link matches the alternate');
            assert.strictEqual((await t.get('/boxes/everyplate.md')).status, 200, 'box twin works');
            const slashKind = await t.get('/boxes/?kind=meat');
            const slashKindAlt = /<link\b[^>]*rel="alternate"[^>]*type="text\/markdown"[^>]*href="([^"]+)"/.exec(slashKind.text);
            assert.strictEqual((slashKindAlt && slashKindAlt[1].replace(/&amp;/g, '&')), 'https://openvibe.food/boxes.md?kind=meat', 'trailing-slash filtered box alternate');
            const slashKindTwin = await t.get('/boxes.md?kind=meat');
            assert.strictEqual(slashKindTwin.status, 200);
            assert.ok(slashKindTwin.text.includes('ButcherBox') && !slashKindTwin.text.includes('EveryPlate'));
            // Express parses repeated query keys as arrays; the twin render must parse them the same way.
            for (const p of ['/boxes?kind=meat&kind=meat', '/boxes?kind=meat&kind=fish', '/boxes?q=coffee&q=tea']) {
                const html = await t.get(p);
                assert.strictEqual(html.status, 200, `${p} HTML`);
                const alt = /<link\b[^>]*rel="alternate"[^>]*type="text\/markdown"[^>]*href="([^"]+)"/.exec(html.text);
                assert.ok(alt, `${p} advertises a twin`);
                const twinUrl = alt[1].replace(/&amp;/g, '&');
                assert.ok((html.headers.get('link') || '').includes(`<${twinUrl}>; rel="alternate"`), `${p} Link header matches the alternate`);
                const twin = await t.get(twinUrl.replace('https://openvibe.food', ''));
                assert.strictEqual(twin.status, 200, `${p} named twin works`);
                for (const name of ['EveryPlate', 'ButcherBox', 'Bean Box', 'Trade Coffee', 'HelloFresh']) {
                    assert.strictEqual(twin.text.includes(name), html.text.includes(name), `${p} twin view matches HTML for ${name}`);
                }
                const headed = await t.get(twinUrl.replace('https://openvibe.food', ''), { method: 'HEAD' });
                assert.strictEqual(headed.status, 200, `${p} HEAD twin works`);
                const queryForm = await t.get(`${p}&format=markdown`);
                assert.strictEqual(queryForm.status, 200, `${p} query form works`);
                const acceptForm = await t.get(p, { headers: { accept: 'text/markdown' } });
                assert.strictEqual(acceptForm.status, 200, `${p} Accept form works`);
            }
            const excluded = ['/boxes/compare', '/boxes/everyplate?people=4&meals=3', '/boxes?diet=keto', '/boxes?q=coffee', '/recalls?class=Class+II', '/recalls/F-0002-2027'];
            for (const p of excluded) {
                const html = await t.get(p);
                assert.ok(!hasAlt(html.text), `${p} does not advertise a Markdown alternate`);
                assert.ok(!/rel="alternate"; type="text\/markdown"/.test(html.headers.get('link') || ''), `${p} has no alternate Link header`);
                const base = p.split('?')[0];
                const named = await t.get(`${base}.md${p.includes('?') ? `?${p.split('?')[1]}` : ''}`);
                assert.strictEqual(named.status, 404, `${p} has no named twin`);
                const format = await t.get(`${p}${p.includes('?') ? '&' : '?'}format=markdown`);
                assert.strictEqual(format.status, 404, `${p} has no format=markdown twin`);
                const accept = await t.get(p, { headers: { accept: 'text/markdown' } });
                assert.match(accept.headers.get('content-type') || '', /^text\/html/);
            }
            const longRecall = await t.get('/recalls/F-0003-2027');
            assert.strictEqual(longRecall.status, 200);
            const desc = /<meta name="description" content="([^"]*)"/.exec(longRecall.text)[1];
            assert.ok(desc.length <= 160, `recall meta description fits: ${desc.length}`);
            assert.ok(desc.includes('A very long recall product name') && desc.includes('Undeclared milk, egg, wheat, soy, sesame and peanuts; may contain traces of tree nuts.'), 'long recall meta description keeps both product and reason');
            assert.ok(longRecall.text.includes(`<meta property="og:description" content="${desc}">`), 'OG description keeps both');
            assert.ok(longRecall.text.includes(`<meta name="twitter:description" content="${desc}">`), 'Twitter description keeps both');
            assert.ok((await t.get('/llms-full.txt')).text.includes(desc), 'llms-full keeps the same recall summary');
            assert.strictEqual((await t.get('/boxes/nope.md')).status, 404, 'missing box has no twin');
            assert.strictEqual((await t.get('/recalls/F-9999-2027.md')).status, 404, 'missing recall has no twin');
        });

        const fullHazards = (await t.get('/llms-full.txt')).text;
        for (const row of HAZARD_CASES) {
            await check(`${row.testName || 'bounded public summaries keep the product and sourced hazards'}: ${row.product}`, async () => {
                const doc = require('linkedom').parseHTML;
                const full = fullHazards;
                const path = `/recalls/${row.identity}`;
                const { status, text } = await t.get(path);
                assert.strictEqual(status, 200, path);
                const { document } = doc(text);
                const summary = document.querySelector('meta[name=description]').content;
                assert.ok(summary.length <= 160, `${path} summary is ${summary.length} characters`);
                for (const fact of [row.identity, row.product, ...row.hazards]) assert.ok(summary.includes(fact), `${path} missing "${fact}": ${summary}`);
                for (const fact of row.excluded) assert.ok(!summary.includes(fact), `${path} must not confuse ${fact} with a confirmed hazard: ${summary}`);
                for (const selector of ['meta[property="og:description"]', 'meta[name="twitter:description"]']) {
                    assert.strictEqual(document.querySelector(selector).content, summary, path + ' ' + selector);
                }
                const graphs = [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap(el => JSON.parse(el.textContent));
                assert.ok(graphs.some(node => node.description === summary), path + ' JSON-LD description');
                const lines = full.split('\n');
                const rowAt = lines.indexOf('URL: https://openvibe.food' + path);
                assert.ok(rowAt >= 0 && lines.slice(rowAt + 1, rowAt + 6).includes(summary), path + ' paired catalog description');
                const why = [...document.querySelectorAll('main h2')].find(h => h.textContent === 'Why it was recalled');
                assert.strictEqual(why?.nextElementSibling?.textContent, row.summary.trim(), path + ' keeps full reason visible');
            });
        }

        await check('nested, indexed and repeated query keys keep actual HTML twin eligibility and view', async () => {
            const cases = [
                ['/boxes', 'diet[]=keto', false],
                ['/boxes/', 'diet%5B0%5D=keto', false],
                ['/boxes/', 'diet[3]=keto&diet[3]=keto', true, 'EveryPlate'],
                ['/boxes/', 'diet=keto&diet[2]=low-carb', true, 'EveryPlate'],
                ['/boxes/', 'q[]=coffee', true, 'EveryPlate'],
                ['/boxes/', 'q=coffee&q=tea', true, 'EveryPlate'],
                ['/boxes/', 'kind[1]=meat&kind[3]=fish', true, 'EveryPlate'],
                ['/boxes/', 'kind[]=meat', true, 'ButcherBox', 'EveryPlate'],
                ['/boxes/', 'kind[3]=meat', true, 'ButcherBox', 'EveryPlate'],
                ['/boxes', 'kind=meat', true, 'ButcherBox', 'EveryPlate'],
                ['/boxes/everyplate', 'people[]=4&meals[]=3', false],
                ['/boxes/everyplate/', 'people[0]=4&meals[2]=3', false],
                ['/boxes/everyplate/', 'people=2&people[0]=4&meals[]=3&meals[]=2', false],
                ['/recalls/', 'page[]=2', false],
                ['/recalls/', 'page[3]=2&page[9]=3', false],
                ['/recalls/', 'page=1&page=2', true, HAZARD_CASES.at(-1).product],
            ];
            for (const [pathname, query, eligible, present, absent] of cases) {
                const page = `${pathname}?${query}`;
                const html = await t.get(page);
                assert.strictEqual(html.status, 200, page);
                assert.strictEqual(hasAlt(html.text), eligible, page + ' head alternate');
                const link = html.headers.get('link') || '';
                const named = pathname.replace(/\/$/, '') + '.md?' + query;
                if (eligible) {
                    const alt = /<link\b[^>]*rel="alternate"[^>]*type="text\/markdown"[^>]*href="([^"]+)"/.exec(html.text)[1];
                    assert.ok(link.includes('<' + alt.replace(/&amp;/g, '&') + '>; rel="alternate"'), page + ' head/HTTP link parity');
                } else {
                    assert.doesNotMatch(link, /rel="alternate"; type="text\/markdown"/, page + ' has no HTTP alternate');
                    assert.match(html.headers.get('x-robots-tag') || '', /noindex/, page + ' HTML noindex');
                }
                for (const method of ['GET', 'HEAD']) {
                    for (const [mode, url, accept] of [['named', named, '*/*'], ['query', page + '&format=markdown', '*/*'], ['Accept', page, 'text/markdown']]) {
                        const r = await t.get(url, { method, headers: { accept } });
                        const label = `${page} ${method} ${mode}`;
                        assert.strictEqual(r.status, eligible || mode === 'Accept' ? 200 : 404, label);
                        assert.match(r.headers.get('content-type') || '', !eligible && mode === 'Accept' ? /^text\/html/ : /^text\/markdown/, label);
                        if (!eligible && mode === 'Accept') assert.match(r.headers.get('x-robots-tag') || '', /noindex/, label);
                        if (method === 'HEAD') assert.strictEqual(r.text, '', label + ' no body');
                        if (method === 'GET' && eligible) {
                            if (present) assert.ok(r.text.includes(present) && html.text.includes(present), label + ' keeps ' + present);
                            if (absent) assert.ok(!r.text.includes(absent) && !html.text.includes(absent), label + ' excludes ' + absent);
                        }
                    }
                }
            }
            // Two in-flight variants must keep their own parsed filters even though the renderer stays anonymous.
            const [keto, meat, unknown] = await Promise.all([
                t.get('/boxes/?diet[0]=keto', { headers: { accept: 'text/markdown' } }),
                t.get('/boxes.md?kind[0]=meat'),
                t.get('/boxes.md?q[]=coffee'),
            ]);
            assert.match(keto.headers.get('content-type') || '', /^text\/html/);
            assert.match(keto.headers.get('x-robots-tag') || '', /noindex/);
            assert.ok(meat.text.includes('ButcherBox') && !meat.text.includes('EveryPlate'));
            assert.ok(unknown.text.includes('EveryPlate'));

        });

        await check('each representation varies on Accept and Cookie, without changing private or conditional responses', async () => {
            const user = t.network.addUser('foodfixtureviewer');
            const path = '/boxes?kind=meat';
            const assertVary = (r) => {
                const fields = (r.headers.get('vary') || '').toLowerCase().split(/\s*,\s*/);
                assert.ok(fields.includes('accept') && fields.includes('cookie'), `Accept and Cookie: ${fields}`);
            };
            const html = await t.get(path);
            assert.match(html.headers.get('cache-control') || '', /\bpublic\b/);
            assertVary(html);
            const signedIn = await t.get(path, { as: user });
            assertVary(signedIn);
            assert.match(signedIn.headers.get('cache-control') || '', /\bprivate, no-store\b/);
            assert.ok(signedIn.text.includes('foodfixtureviewer'));
            for (const [url, accept] of [[path, 'text/markdown'], ['/boxes.md?kind=meat', '*/*'], [path + '&format=markdown', '*/*']]) {
                const opts = { as: user, headers: { accept } };
                const markdown = await t.get(url, opts);
                assert.strictEqual(markdown.status, 200);
                assert.match(markdown.headers.get('content-type') || '', /^text\/markdown/);
                assertVary(markdown);
                assert.ok(!markdown.text.includes('foodfixtureviewer'));
                assert.match(markdown.headers.get('cache-control') || '', url === path ? /\bprivate\b/ : /\bpublic\b/);
                const head = await t.get(url, { ...opts, method: 'HEAD' });
                assertVary(head);
                assert.strictEqual(head.text, '');
                const cached = await t.get(url, { ...opts, headers: { accept, 'If-None-Match': markdown.headers.get('etag') } });
                assert.strictEqual(cached.status, 304);
                assertVary(cached);
            }
        });

        await check('a failed recall or recipe lookup leaves discovery available; a long recall history cannot crowd out checked recipes', async () => {
            const origRecalls = t.ctx.recalls.indexed;
            const origRecipes = t.ctx.library.reviewed;
            const reviewed = [{ ...recipe('beans-and-rice', 'Beans and Rice'), cost: 1.25, cost_partial: false }];
            const manyRecalls = Array.from({ length: 1500 }, (_, i) => ({
                recall_number: `F-${String(i + 10).padStart(4, '0')}-2027`, reported_on: '2026-10-14',
                product: `Frozen pepperoni pizza ${i}, Net Weight 17 oz`, reason: `Undeclared milk (${i}).`,
            }));
            try {
                t.ctx.recalls.indexed = async () => { throw new Error('recalls down'); };
                t.ctx.library.reviewed = async () => reviewed;
                let map = await t.get('/sitemap.xml');
                let full = await t.get('/llms-full.txt');
                assert.strictEqual(map.status, 200, 'sitemap survives recall lookup failure');
                assert.strictEqual(full.status, 200, 'llms-full survives recall lookup failure');
                assert.ok(map.text.includes('/updates</loc>') && map.text.includes('/boxes/everyplate</loc>') && map.text.includes('/recipes/library/beans-and-rice</loc>'));
                assert.ok(full.text.includes('https://openvibe.food/updates\n') && full.text.includes('https://openvibe.food/recipes/library/beans-and-rice\n'));

                t.ctx.recalls.indexed = async () => manyRecalls;
                t.ctx.library.reviewed = async () => { throw new Error('library down'); };
                map = await t.get('/sitemap.xml');
                full = await t.get('/llms-full.txt');
                assert.strictEqual(map.status, 200, 'sitemap survives recipe lookup failure');
                assert.strictEqual(full.status, 200, 'llms-full survives recipe lookup failure');
                assert.ok(map.text.includes('/boxes/everyplate</loc>') && map.text.includes('/recalls/F-0010-2027</loc>'));
                assert.ok(full.text.includes('EveryPlate food box. Cost: from $5.99 a serving.') && full.text.includes('Frozen pepperoni pizza 0'));

                t.ctx.library.reviewed = async () => reviewed;
                full = await t.get('/llms-full.txt');
                assert.strictEqual(full.status, 200);
                assert.ok(full.text.includes('https://openvibe.food/recipes/library/beans-and-rice\n'), 'checked recipe survives the recall history');
                assert.ok(full.text.includes('$1.25 to buy') && full.text.includes('About 25 min'), 'recipe facts stay in llms-full');
                assert.ok(full.text.includes('(truncated:'), 'long recall history says what was left on llms.txt');
            } finally {
                t.ctx.recalls.indexed = origRecalls;
                t.ctx.library.reviewed = origRecipes;
            }
        });

        await check('every described food, box, recipe and recall answer passes seo-types conformance', async () => {
            for (const f of FOODS) {
                const d = seoPages.describePage({ path: `/foods/${f.slug}`, title: f.name, baseUrl: 'https://openvibe.food' });
                assert.deepStrictEqual(d.problems, [], `${f.slug}: ${d.problems.join('; ')}`);
            }
            for (const b of BOXES) {
                const d = seoPages.describePage({ path: `/boxes/${b.slug}`, title: b.name, baseUrl: 'https://openvibe.food' });
                assert.deepStrictEqual(d.problems, [], `${b.slug}: ${d.problems.join('; ')}`);
            }
            const r = recipe('beans-and-rice', 'Beans and Rice');
            assert.deepStrictEqual(seoPages.describePage({ path: '/recipes/library/beans-and-rice', title: r.title, answer: seoPages.recipeAnswer(r), baseUrl: 'https://openvibe.food' }).problems, []);
            assert.deepStrictEqual(seoPages.describePage({ path: '/recalls/F-0001-2027', title: seoPages.recallTitle(RECALL), answer: seoPages.recallAnswer(RECALL), baseUrl: 'https://openvibe.food' }).problems, []);
        });
    } finally {
        await t.close();
        done();
    }
})().catch((e) => { console.error(e); process.exit(1); });
