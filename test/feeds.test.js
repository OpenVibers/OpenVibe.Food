'use strict';
/**
 * RSS, Atom and JSON feeds on OpenVibe.Food: published recipes from the library, newest first, through
 * openvibe-shared/seo.feedXml. Hidden recipes stay out. Feeds send cache headers and ETag/304 revalidation;
 * pages carry head links via seo.feedLinkTags, and llms.txt names the feeds.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');

const assertAtomRfc4287 = (xml, name, url) => {
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/, 'Atom root');
    assert.ok(xml.includes(`<author><name>${name}</name><uri>${url}</uri></author>`), 'feed-level author');
    assert.match(xml, /<updated>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z<\/updated>/, 'feed updated');
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
    assert.ok(entries.length > 0, 'Atom entries');
    for (const e of entries) {
        assert.match(e, /<id>[^<]+<\/id>/, 'entry id');
        assert.match(e, /<title>[^<]+<\/title>/, 'entry title');
        assert.match(e, /<link href="https?:\/\/[^"]+"\/>/, 'entry link');
        assert.match(e, /<updated>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z<\/updated>/, 'entry updated');
    }
};

(async () => {
    const t = await boot();
    try {
        const db = t.ctx.s.db;
        const add = async (id, slug, title, status, created) => {
            await db.query(
                `INSERT INTO food_library_recipes (id, slug, title, theme, serves, minutes, ingredients, steps, notes, to_buy, cost, cost_partial, status, created_at)
                 VALUES ($1, $2, $3, $4, 4, 20, $5::jsonb, $6::jsonb, null, $7::jsonb, 3.50, false, $8, $9)`,
                [id, slug, title, 'a cheap dinner', JSON.stringify([{ name: 'Rice', amount: '2 cups', food: 'white-rice' }]),
                    JSON.stringify(['Cook it.']), JSON.stringify([{ slug: 'white-rice', name: 'Rice', price: 3.50 }]), status, created],
            );
        };
        await add('lib_new', 'newer-soup', 'Newer Soup', 'published', '2026-12-17T10:00:00.000Z');
        await add('lib_old', 'older-stew', 'Older Stew', 'published', '2026-12-16T10:00:00.000Z');
        await add('lib_hidden', 'secret-pie', 'Hidden Secret Pie', 'hidden', '2026-12-17T12:00:00.000Z');

        await check('RSS, Atom and JSON feeds list only public recipes with validators, head links and llms line', async () => {
            const rss = await t.get('/feed.xml');
            assert.strictEqual(rss.status, 200, rss.text);
            assert.match(rss.headers.get('content-type'), /^application\/rss\+xml/);
            assert.strictEqual(rss.headers.get('cache-control'), 'public, max-age=300');
            assert.ok(rss.headers.get('etag'), 'RSS has an ETag');
            assert.match(rss.text, /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<rss version="2\.0"/);
            assert.ok(rss.text.includes('<title>Newer Soup</title>'));
            assert.ok(rss.text.includes('<link>https://openvibe.food/recipes/library/newer-soup</link>'));
            assert.ok(rss.text.includes('<guid isPermaLink="false">urn:openvibe.food:recipe:newer-soup</guid>'));
            assert.ok(rss.text.indexOf('Newer Soup') < rss.text.indexOf('Older Stew'), 'newest first');
            assert.ok(!rss.text.includes('Hidden Secret Pie') && !rss.text.includes('secret-pie'), 'hidden recipes stay out');

            const atom = await t.get('/feed.atom');
            assert.strictEqual(atom.status, 200, atom.text);
            assert.match(atom.headers.get('content-type'), /^application\/atom\+xml/);
            assert.strictEqual(atom.headers.get('cache-control'), 'public, max-age=300');
            assert.ok(atom.headers.get('etag'), 'Atom has an ETag');
            assert.match(atom.text, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/);
            assert.match(atom.text, /<title>Newer Soup<\/title><link href="https:\/\/openvibe\.food\/recipes\/library\/newer-soup"\/>/);
            assert.ok(!atom.text.includes('Hidden Secret Pie') && !atom.text.includes('secret-pie'));
            const cached = await t.get('/feed.atom', { headers: { 'if-none-match': atom.headers.get('etag') } });
            assert.strictEqual(cached.status, 304, 'If-None-Match revalidates with 304');

            const json = await t.get('/feed.json');
            const jsonAgain = await t.get('/feed.json');
            assert.strictEqual(json.status, 200, json.text);
            assert.match(json.headers.get('content-type'), /^application\/feed\+json/);
            assert.strictEqual(json.headers.get('cache-control'), 'public, max-age=300');
            assert.ok(json.headers.get('etag'), 'JSON Feed has an ETag');
            assert.strictEqual(json.text, jsonAgain.text, 'the JSON Feed is byte-identical between calls');
            const feed = JSON.parse(json.text);
            assert.strictEqual(feed.version, 'https://jsonfeed.org/version/1.1');
            assert.strictEqual(feed.title, 'OpenVibe.Food: new recipes');
            assert.strictEqual(feed.home_page_url, 'https://openvibe.food/recipes/library');
            assert.strictEqual(feed.feed_url, 'https://openvibe.food/feed.json');
            assert.strictEqual(feed.description, 'New budget recipes on OpenVibe.Food, written by OpenVibe.AI from the food list.');
            assert.deepStrictEqual(feed.authors, [{ name: 'OpenVibe.Food', url: 'https://openvibe.food/' }]);
            assert.strictEqual(feed.items.length, 2, 'only the two published recipes are listed');
            assert.strictEqual(feed.items[0].id, 'urn:openvibe.food:recipe:newer-soup');
            assert.strictEqual(feed.items[0].url, 'https://openvibe.food/recipes/library/newer-soup');
            assert.strictEqual(feed.items[0].title, 'Newer Soup');
            assert.strictEqual(feed.items[0].content_text, "Serves 4 · About 20 min · $3.50 to buy. A budget recipe written by OpenVibe.AI from OpenVibe.Food's food list.");
            assert.strictEqual(feed.items[0].date_published, '2026-12-17T10:00:00.000Z');
            assert.strictEqual(feed.items[0].date_modified, '2026-12-17T10:00:00.000Z');
            assert.strictEqual(feed.items[1].id, 'urn:openvibe.food:recipe:older-stew');
            assert.strictEqual(feed.items[1].url, 'https://openvibe.food/recipes/library/older-stew');
            assert.strictEqual(feed.items[1].title, 'Older Stew');
            assert.ok(feed.items[0].date_published > feed.items[1].date_published, 'newest first');
            assert.ok(!json.text.includes('Hidden Secret Pie') && !json.text.includes('secret-pie'), 'hidden recipes stay out of the JSON Feed');
            assert.strictEqual((await t.get('/feed.json', { headers: { 'if-none-match': json.headers.get('etag') } })).status, 304, 'JSON Feed If-None-Match revalidates with 304');
            assert.strictEqual((await t.get('/feed.json', { headers: { 'if-none-match': '"stale"' } })).status, 200);

            for (const p of ['/', '/recipes/library']) {
                const page = (await t.get(p)).text;
                assert.ok(page.includes('<link rel="alternate" type="application/rss+xml" title="OpenVibe.Food: new recipes" href="/feed.xml">'), `${p}: RSS head link`);
                assert.ok(page.includes('<link rel="alternate" type="application/atom+xml" title="OpenVibe.Food: new recipes" href="/feed.atom">'), `${p}: Atom head link`);
                assert.ok(page.includes('<link rel="alternate" type="application/feed+json" title="OpenVibe.Food: new recipes" href="/feed.json">'), `${p}: JSON Feed head link`);
            }
            const llms = (await t.get('/llms.txt')).text;
            assert.ok(llms.includes('- [Feeds](https://openvibe.food/feed.xml): RSS, Atom (https://openvibe.food/feed.atom) and JSON Feed (https://openvibe.food/feed.json) for new recipes'), llms);
        });
        await check('Atom output is valid RFC 4287 with a feed-level author and entry updates', async () => {
            const r = await t.get('/feed.atom');
            assert.strictEqual(r.status, 200, r.text);
            assertAtomRfc4287(r.text, 'OpenVibe.Food', 'https://openvibe.food/');
            const again = await t.get('/feed.atom');
            assert.strictEqual(r.text, again.text, 'Atom is stable between calls');
        });
    } finally { await t.close(); }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
