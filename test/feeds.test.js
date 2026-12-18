'use strict';
/**
 * RSS and Atom feeds on OpenVibe.Food: published recipes from the library, newest first, through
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

        await check('RSS and Atom feeds list only public recipes with validators, head links and llms line', async () => {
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

            for (const p of ['/', '/recipes/library']) {
                const page = (await t.get(p)).text;
                assert.ok(page.includes('<link rel="alternate" type="application/rss+xml" title="OpenVibe.Food: new recipes" href="/feed.xml">'), `${p}: RSS head link`);
                assert.ok(page.includes('<link rel="alternate" type="application/atom+xml" title="OpenVibe.Food: new recipes" href="/feed.atom">'), `${p}: Atom head link`);
            }
            const llms = (await t.get('/llms.txt')).text;
            assert.ok(llms.includes('- [Feeds](https://openvibe.food/feed.xml): RSS and Atom (https://openvibe.food/feed.atom) for new recipes'), llms);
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
