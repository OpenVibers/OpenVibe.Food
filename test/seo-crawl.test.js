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
    const source = { async listItems() { return { items: [RECALL, LONG_RECALL], next_after: 2, more: false, sources: {} }; } };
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
