'use strict';
/**
 * Plan-seo-agents §1 adoption for OpenVibe.Food: every public page is described once with
 * openvibe-shared/seo-types (server/seo-pages.js); the head, JSON-LD, Markdown twin Link header, sitemap
 * entry and llms line come from that description, and tests assert `problems` is empty (plain answer,
 * reading ease, absolute https canonical) and the rendered page matches it.
 */
const assert = require('assert');
const { readingEase } = require('openvibe-shared/seo-types');
const { boot, check, done } = require('./helpers/boot');
const seoPages = require('../server/seo-pages');
const foods = require('../server/food/foods');
const boxes = require('../server/food/boxes');

const BASE = 'https://openvibe.food';
const escAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATIC_PATHS = [
    '/', '/near', '/plan', '/foods', '/boxes', '/delivery', '/recalls', '/updates',
    '/recipes', '/recipes/library',
];

(async () => {
    await check('every described public page has no problems: plain answer <=160 chars, reading ease 60+, https canonical', () => {
        const samples = [
            ...STATIC_PATHS.map((path) => ({ path })),
            { path: `/foods/${foods.FOODS[0].slug}`, title: foods.FOODS[0].name },
            { path: `/boxes/${boxes.list({})[0].slug}`, title: boxes.list({})[0].name },
            { path: '/recalls/F-0123-2027', title: 'Recall: a frozen pizza' },
            { path: '/recipes/library/beans-and-rice', title: 'Beans and rice' },
        ];
        for (const sample of samples) {
            const page = seoPages.describePage({ ...sample, baseUrl: BASE });
            assert.deepStrictEqual(page.problems, [], `${sample.path}: ${page.problems.join('; ')}`);
            assert.ok(page.answer.length > 0 && page.answer.length <= 160, `${sample.path}: answer length`);
            assert.ok(readingEase(page.answer) >= 60, `${sample.path}: reading ease ${readingEase(page.answer)}`);
            assert.ok(page.url.startsWith('https://openvibe.food/'), `${sample.path}: https canonical`);
            assert.ok(page.linkHeader.includes('rel="alternate"; type="text/markdown"'), `${sample.path}: twin Link header`);
        }
    });

    const t = await boot();
    try {
        await check('indexable pages render the described title, answer, canonical, robots and JSON-LD', async () => {
            for (const path of ['/', '/near', '/plan', '/foods', '/boxes', '/delivery', '/recalls', '/updates']) {
                const d = seoPages.describePage({ path, baseUrl: BASE });
                const r = await t.get(path);
                assert.strictEqual(r.status, 200, path);
                assert.ok(r.text.includes(`<meta name="description" content="${escAttr(d.answer)}">`), `${path}: described meta description`);
                assert.match(r.text, new RegExp(`<link rel="canonical" href="${d.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">`), `${path}: described canonical`);
                assert.ok(r.text.includes('<meta name="robots" content="index, follow">'), `${path}: robots`);
                const blocks = [...r.text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
                const flat = blocks.flatMap((b) => (Array.isArray(b) ? b : b['@graph'] ? b['@graph'] : [b]));
                for (const node of d.jsonLd) assert.ok(flat.some((x) => x['@type'] === node['@type']), `${path}: described JSON-LD ${node['@type']}`);
                assert.strictEqual(r.headers.get('link'), d.linkHeader, `${path}: described twin/llms Link header`);
            }
            const food = foods.FOODS[0];
            const foodPage = seoPages.describePage({ path: `/foods/${food.slug}`, baseUrl: BASE, title: food.name });
            const foodRes = await t.get(`/foods/${food.slug}`);
            assert.strictEqual(foodRes.status, 200);
            assert.ok(foodRes.text.includes(`<meta name="description" content="${escAttr(foodPage.answer)}">`), 'food page uses its described answer');
            assert.ok(foodRes.text.includes(`<link rel="canonical" href="https://openvibe.food/foods/${food.slug}">`), 'food canonical');
            assert.strictEqual(foodRes.headers.get('link'), foodPage.linkHeader, 'food twin Link header');
        });

        await check('discovery comes from the same descriptions: sitemap entries and llms pages', async () => {
            const sitemap = await t.get('/sitemap.xml');
            assert.strictEqual(sitemap.status, 200);
            const llmsFull = await t.get('/llms-full.txt');
            assert.strictEqual(llmsFull.status, 200);
            for (const path of ['/', '/near', '/plan', '/foods', '/boxes', '/delivery', '/recalls', '/updates', `/foods/${foods.FOODS[0].slug}`]) {
                const d = seoPages.describePage({ path, baseUrl: BASE });
                assert.ok(sitemap.text.includes(`<loc>${d.sitemap.loc}</loc>`), `sitemap has ${d.sitemap.loc}`);
                assert.ok(llmsFull.text.includes(`URL: ${d.url}\n`), `llms-full has ${d.url}`);
                assert.ok(llmsFull.text.includes(d.answer), `llms-full carries the described answer for ${path}`);
            }
            const llms = await t.get('/llms.txt');
            assert.strictEqual(llms.status, 200);
            for (const path of ['/', '/near', '/plan', '/foods', '/recalls', '/updates']) {
                const d = seoPages.describePage({ path, baseUrl: BASE });
                const twin = path === '/' ? `${BASE}/index.md` : `${d.url}.md`;
                assert.ok(llms.text.includes(twin), `llms.txt names ${path}'s described twin ${twin}`);
                assert.ok(llms.text.includes(d.answer), `llms.txt carries the described line for ${path}`);
            }
        });
    } finally {
        await t.close();
        done();
    }
})().catch((e) => { console.error(e); process.exit(1); });
