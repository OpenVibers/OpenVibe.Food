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
const seoPages = require('../seo-pages');

const SITE_NAME = 'OpenVibe.Food';
const DESCRIPTION = 'OpenVibe.Food — What should we eat? Find food banks and budget grocery stores near you, plan meals, and cook from what is in your cupboard.';
const DISALLOW = ['/auth/', '/api/', '/pantry', '/plan/saved', '/plan/p/', '/plan/join/'];

function dayOf(ts) {
    const m = String(ts == null ? '' : ts).match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
}
function siteUpdated() {
    try { return dayOf(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'STATUS.json'), 'utf8')).updated); } catch { return null; }
}

function createDiscoveryRoutes(ctx) {
    const { config } = ctx;
    const r = asyncRouter();
    const site = String(config.baseUrl).replace(/\/+$/, '');
    const abs = (p) => `${site}${p}`;
    const TEXT = cache.htmlHeaders({ maxAge: 3600 });
    const described = (path, note) => {
        const { llms } = seoPages.describePage({ path, baseUrl: site });
        return { ...llms, ...(note ? { note } : {}) };
    };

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
                    described('/'),
                    described('/near'),
                    described('/plan'),
                    described('/foods'),
                    described('/recalls'),
                    described('/recipes/library'),
                    described('/updates'),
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

    const allEntries = async () => {
        // Each source is optional: a failed recall or recipe lookup leaves the static pages, foods, boxes and the
        // other healthy source available instead of turning /sitemap.xml and /llms-full.txt into a 500.
        const safe = async (fn) => { try { return await fn(); } catch { return []; } };
        const [recalls, recipes] = await Promise.all([
            ctx.recalls ? safe(() => ctx.recalls.indexed()) : [],
            ctx.library ? safe(() => ctx.library.reviewed()) : [],
        ]);
        return { baseUrl: site, updated: siteUpdated(), recalls, recipes };
    };

    r.get('/llms-full.txt', (_req, res, next) => {
        void (async () => {
            const pages = seoPages.llmsPages(await allEntries());
            res.type('text/plain').set('Cache-Control', TEXT).send(seo.llmsFull({
                site: SITE_NAME,
                summary: 'Every public page of OpenVibe.Food, one entry each.',
                base: site,
                maxBytes: 64 * 1024,
                sections: [{ title: 'Pages', pages }],
            }));
        })().catch(next);
    });

    r.get('/sitemap.xml', (_req, res, next) => {
        void (async () => {
            // Every public page's sitemap entry comes from its seo-types description (server/seo-pages.js); the
            // data dates (STATUS.json, recall report days, recipe check days) are lastmod hints.
            const urls = seoPages.sitemapEntries(await allEntries());
            res.type('application/xml').set('Cache-Control', TEXT).send(seo.sitemapXml(urls));
        })().catch(next);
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

module.exports = { createDiscoveryRoutes, DESCRIPTION, SITE_NAME };
