'use strict';

/**
 * Crawl artifacts for openvibe.food, built with openvibe-shared/seo: robots.txt, sitemap.xml, llms.txt and
 * llms-full.txt, and the home page's JSON-LD. The public pages are for search engines and AI crawlers; sign-in, the
 * API and anything personal (a pantry, a saved plan) are not.
 *
 * The sitemap carries every food page (server/food/foods.js) as well as the site's own pages, and llms-full.txt lists
 * the same set — the two must stay the same list.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const seo = require('openvibe-shared/seo');
const cache = require('openvibe-shared/cache-policy');
const { asyncRouter } = require('./router');
const foods = require('../food/foods');

const SITE_NAME = 'OpenVibe.Food';
const DESCRIPTION = 'OpenVibe.Food — What should we eat? Find food banks and budget grocery stores near you, plan meals, and cook from what is in your cupboard.';
const DISALLOW = ['/auth/', '/api/', '/pantry', '/plan/saved', '/plan/p/', '/plan/join/'];

const PAGE_TEXT = {
    '/': ['OpenVibe.Food home', 'OpenVibe.Food: What should we eat? Find food near you, plan budget meals and cook from your cupboard.'],
    '/near': ['Food near you', 'Food banks, soup kitchens, community fridges and budget grocery stores near a place, from OpenStreetMap.'],
    '/plan': ['Meal plan', 'Plan meals for one person, a couple or a group for up to fourteen days, with a shopping list and an estimated cost.'],
    '/foods': ['The food list', 'Every food OpenVibe.Food plans with: nutrition per serving and per 100 g, and a typical price band.'],
    '/recalls': ['Food recalls', 'The FDA\'s food recall reports, newest first: what was recalled, by whom, why, where it was sold and how serious it is (openFDA, public domain).'],
    '/updates': ['What shipped on OpenVibe.Food', 'This site\'s update log, from the network changelog feed.'],
    '/boxes': ['Food boxes and meal kits', 'Every meal kit, ready-meal service and food box (produce, meat and fish, snacks, coffee, baby food, dog food) side by side, with the prices their own pages state.'],
    '/delivery': ['Food delivery', 'Search DoorDash, Uber Eats, Grubhub, Seamless, Caviar and Instacart at once, and compare meal kits.'],
};
const SUMMARIES = {
    '/': 'Find food near you, plan budget meals and cook from what you have.',
    '/near': 'Food banks and budget grocery stores near a place, from OpenStreetMap.',
    '/plan': 'A meal plan with a shopping list and an estimated cost.',
    '/foods': 'Nutrition per serving and per 100 g, and a typical price band, for every food.',
    '/recalls': 'The FDA\'s food recall reports, newest first.',
    '/boxes': 'Every meal kit, ready-meal service and food box side by side, with the prices their own pages state.',
    '/delivery': 'Search the delivery apps at once and compare meal kits.',
    '/updates': 'What shipped on the site.',
};

function dayOf(ts) {
    const m = String(ts == null ? '' : ts).match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
}
function siteUpdated() {
    try { return dayOf(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'STATUS.json'), 'utf8')).updated); } catch { return null; }
}

function homeJsonLd(config) {
    const site = String(config.baseUrl).replace(/\/+$/, '');
    return [
        seo.jsonLd.website({ name: SITE_NAME, url: site, description: DESCRIPTION }),
        seo.jsonLd.softwareApp({ name: SITE_NAME, url: site, description: DESCRIPTION, category: 'BusinessApplication', keywords: 'food, meal planning, food banks, OpenStreetMap' }),
        seo.jsonLd.webPage({ name: SITE_NAME, url: `${site}/`, description: DESCRIPTION, siteUrl: site }),
    ];
}

/** Every public page, the food pages included (the sitemap and llms-full.txt both read this). */
const publicPages = () => [
    { path: '/', changefreq: 'weekly', priority: 1.0 },
    { path: '/near', changefreq: 'weekly', priority: 0.9 },
    { path: '/plan', changefreq: 'weekly', priority: 0.9 },
    { path: '/foods', changefreq: 'weekly', priority: 0.8 },
    { path: '/recalls', changefreq: 'daily', priority: 0.8 },
    // 12-15 (the owner: "anything not offered to search engines is offered"): food boxes and delivery are indexable
    // and were in no sitemap.
    { path: '/boxes', changefreq: 'weekly', priority: 0.8 },
    { path: '/delivery', changefreq: 'weekly', priority: 0.7 },
    { path: '/updates', changefreq: 'daily', priority: 0.5 },
    ...foods.FOODS.map((f) => ({
        path: `/foods/${f.slug}`, changefreq: 'monthly', priority: 0.5,
        title: f.name, text: `${f.name} (${f.group_name})${f.price != null ? `, typically ${f.price} to ${f.price_max} a pack` : ''}. ${SUMMARIES['/foods']}`,
    })),
];

function createDiscoveryRoutes(ctx) {
    const { config } = ctx;
    const r = asyncRouter();
    const site = String(config.baseUrl).replace(/\/+$/, '');
    const abs = (p) => `${site}${p}`;
    const TEXT = cache.htmlHeaders({ maxAge: 3600 });

    r.get('/robots.txt', (_req, res) => {
        res.type('text/plain').set('Cache-Control', TEXT).send(
            '# openvibe.food: the public pages are for search and AI crawlers; sign-in, the API and anything personal are not.\n'
            + seo.robotsTxt({ sitemaps: [abs('/sitemap.xml')], disallow: DISALLOW })
            + `# Agent manifest: ${abs('/.well-known/agent.json')}\n`);
    });

    r.get('/llms.txt', (_req, res) => {
        res.type('text/plain').set('Cache-Control', TEXT).send(seo.llmsTxt({
            name: SITE_NAME,
            summary: 'OpenVibe.Food: What should we eat? Find food banks and budget grocery stores near you, plan budget meals, and cook from what is in your cupboard.',
            details: 'Every page is server-rendered and readable without JavaScript. Places come from OpenStreetMap © contributors (ODbL).',
            markdown: true,
            base: site,
            sections: [
                { title: 'Start here', links: [
                    { title: 'OpenVibe.Food', url: abs('/'), note: 'What should we eat?' },
                    { title: 'Food near you', url: abs('/near'), note: 'food banks and budget grocery stores, from OpenStreetMap' },
                    { title: 'Meal plan', url: abs('/plan'), note: 'a shopping list and an estimated cost' },
                    { title: 'The food list', url: abs('/foods'), note: 'nutrition and typical prices' },
                    { title: 'Food recalls', url: abs('/recalls'), note: 'the FDA\'s food recall reports through OpenVibe.Sources, newest first, by product, company, class and state' },
                    { title: 'Recipe library', url: abs('/recipes/library'), note: 'budget recipes written by OpenVibe.AI from the food list, each with what to buy and its typical cost; a recipe a person checked is marked so' },
                    { title: 'What shipped on OpenVibe.Food', url: abs('/updates') },
                ] },
                { title: 'API', links: [{ title: 'The API', url: abs('/api/v1/foods'), note: 'JSON: places, foods, plans, pantry' }] },
            ],
            optional: [
                { title: 'Sitemap', url: abs('/sitemap.xml') },
                { title: 'Feeds', url: abs('/feed.xml'), note: `RSS, Atom (${abs('/feed.atom')}) and JSON Feed (${abs('/feed.json')}) for new recipes` },
                { title: 'Full text for language models', url: abs('/llms-full.txt') },
                { title: 'Release metadata (JSON)', url: abs('/release.json') },
                { title: 'OpenVibe.Network', url: 'https://openvibe.network', note: 'accounts, apps and grants' },
                { title: 'OpenVibe.Services', url: 'https://openvibe.services', note: 'apps, keys and capability grants' },
                { title: 'OpenStreetMap', url: 'https://www.openstreetmap.org/copyright', note: 'the place data, © contributors, ODbL' },
            ],
        }));
    });

    r.get('/llms-full.txt', (_req, res) => {
        const pages = publicPages().map((p) => ({
            url: p.path,
            title: p.title || PAGE_TEXT[p.path][0],
            text: p.text || PAGE_TEXT[p.path][1],
        }));
        res.type('text/plain').set('Cache-Control', TEXT).send(seo.llmsFull({
            site: SITE_NAME,
            summary: 'Every public page of OpenVibe.Food, one entry each.',
            base: site,
            maxBytes: 64 * 1024,
            sections: [{ title: 'Pages', pages }],
        }));
    });

    r.get('/sitemap.xml', async (_req, res) => {
        const lastmod = siteUpdated();
        const urls = publicPages().map((e) => ({ loc: abs(e.path), ...(lastmod ? { lastmod } : {}), changefreq: e.changefreq, priority: e.priority }));
        // Every recall that says what and why; its date is the day the FDA reported it.
        if (ctx.recalls) for (const x of await ctx.recalls.indexed()) urls.push({ loc: abs(`/recalls/${x.recall_number}`), ...(x.reported_on ? { lastmod: String(x.reported_on).slice(0, 10) } : {}), changefreq: 'weekly', priority: 0.6 });
        // Library recipes a person checked (the others are noindex until then).
        if (ctx.library) for (const x of await ctx.library.reviewed()) urls.push({ loc: abs(`/recipes/library/${x.slug}`), lastmod: String(x.reviewed_at || x.created_at).slice(0, 10), changefreq: 'monthly', priority: 0.6 });
        res.type('application/xml').set('Cache-Control', TEXT).send(seo.sitemapXml(urls));
    });

    // New recipes: published recipes from the library, newest first, through seo.feedXml. Hidden ones never.
    async function feedItems() {
        if (!ctx.library) return [];
        const { recipes } = await ctx.library.list({ limit: 50, offset: 0, staff: false });
        return recipes.slice(0, 50).map((x) => {
            const bits = [x.serves ? `Serves ${x.serves}` : null, x.minutes ? `About ${x.minutes} min` : null, x.cost != null ? `$${Number(x.cost).toFixed(2)} to buy${x.cost_partial ? '+' : ''}` : null].filter(Boolean).join(' · ');
            return {
                title: String(x.title || 'Recipe').slice(0, 160),
                link: abs(`/recipes/library/${encodeURIComponent(x.slug)}`),
                guid: `urn:openvibe.food:recipe:${x.slug}`,
                description: `${bits ? `${bits}. ` : ''}A budget recipe written by OpenVibe.AI from OpenVibe.Food's food list.`.replace(/\s+/g, ' ').trim().slice(0, 500),
                ...(x.created_at ? { published: x.created_at, updated: x.created_at } : {}),
            };
        });
    }
    const feedUpdatedOf = (items) => items.reduce((max, it) => { const d = it.updated || it.published; const t = d ? Date.parse(d) : NaN; return Number.isFinite(t) && (!max || t > Date.parse(max)) ? new Date(t).toISOString() : max; }, null) || '1970-01-01T00:00:00.000Z';
    const sendFeed = (req, res, format) => {
        void (async () => {
            const items = await feedItems();
            const xml = seo.feedXml({
                title: 'OpenVibe.Food: new recipes',
                link: abs('/recipes/library'),
                description: 'New budget recipes on OpenVibe.Food, written by OpenVibe.AI from the food list.',
                language: 'en',
                selfUrl: abs(format === 'rss' ? '/feed.xml' : format === 'atom' ? '/feed.atom' : '/feed.json'),
                publisher: { name: SITE_NAME, url: abs('/') },
                updated: feedUpdatedOf(items),
                items,
            }, { format });
            const etag = `"${crypto.createHash('sha256').update(xml).digest('hex').slice(0, 32)}"`;
            res.type(format === 'rss' ? 'application/rss+xml' : format === 'atom' ? 'application/atom+xml' : 'application/feed+json').set('Cache-Control', 'public, max-age=300').set('ETag', etag);
            const inm = req.headers && req.headers['if-none-match'];
            if (inm && String(inm).split(',').some((t) => t.trim() === etag || t.trim() === `W/${etag}`)) return res.status(304).end();
            return res.send(xml);
        })().catch(() => {
            if (!res.headersSent) res.status(503).type('text/plain').send('Feeds are unavailable right now.');
        });
    };
    r.get('/feed.xml', (req, res) => sendFeed(req, res, 'rss'));
    r.get('/feed.atom', (req, res) => sendFeed(req, res, 'atom'));
    r.get('/feed.json', (req, res) => sendFeed(req, res, 'json'));

    return r;
}

module.exports = { createDiscoveryRoutes, homeJsonLd, publicPages, DESCRIPTION, SITE_NAME };
