'use strict';
/**
 * One description per public OpenVibe.Food page (openvibe-shared/seo-types): the head, JSON-LD, Markdown twin
 * links, llms.txt line and sitemap entry come from the same object. Answers are plain sentences under 160
 * characters; tests assert `problems` is empty and every indexable page renders its described head.
 */
const { describe } = require('openvibe-shared/seo-types');
const foods = require('./food/foods');

const SITE = 'food';
const DEFAULT_BASE = 'https://openvibe.food';
const baseOf = (baseUrl) => String(baseUrl || DEFAULT_BASE).replace(/\/+$/, '') || DEFAULT_BASE;

const STATIC_INPUTS = Object.freeze({
    home: Object.freeze({
        type: 'home', path: '/', title: 'Food banks, cheap meals, every delivery app',
        answer: 'Food banks, grocers, cheap meal plans and recipes.',
    }),
    near: Object.freeze({
        type: 'listing', path: '/near', title: 'Food near you',
        answer: 'Food banks, pantries and budget grocery stores near a place, from OpenStreetMap.',
    }),
    plan: Object.freeze({
        type: 'tool', path: '/plan', title: 'Meal plan',
        answer: 'A budget meal plan with a shopping list and an estimated cost, from the OpenVibe.Food food list.',
    }),
    foods: Object.freeze({
        type: 'listing', path: '/foods', title: 'The food list',
        answer: 'Every food OpenVibe.Food plans with: nutrition per serving and per 100 g, and the typical price band.',
    }),
    recalls: Object.freeze({
        type: 'listing', path: '/recalls', title: 'Food recalls from the FDA',
        answer: 'The FDA\'s food recall reports, newest first: what was recalled, by whom, why, where it was sold and how serious it is.',
    }),
    boxes: Object.freeze({
        type: 'listing', path: '/boxes', title: 'Food boxes, compared',
        answer: 'Compare meal kits, ready meals and food boxes: prices, plan sizes, diets and shipping.',
    }),
    delivery: Object.freeze({
        type: 'listing', path: '/delivery', title: 'Delivery and meal kits, compared',
        answer: 'Search every delivery app at once and compare meal kit prices, sizes and diets.',
    }),
    updates: Object.freeze({
        type: 'listing', path: '/updates', title: 'What shipped on OpenVibe.Food',
        answer: 'Every change shipped to OpenVibe.Food, newest first, from the shared update log.',
    }),
    recipes: Object.freeze({
        type: 'tool', path: '/recipes', title: 'Recipe ideas',
        answer: 'Budget recipe ideas from what is in your cupboard, costed from the food list, plus a library of cheap recipes. Written by AI.',
    }),
    library: Object.freeze({
        type: 'listing', path: '/recipes/library', title: 'Recipe library',
        answer: 'Budget recipes written by AI from OpenVibe.Food\'s food list, each with what to buy and its typical cost.',
    }),
});

const BY_PATH = Object.freeze(Object.fromEntries(Object.values(STATIC_INPUTS).map((input) => [input.path, input])));

function build(input, baseUrl = DEFAULT_BASE, title = input.title, robots = 'index, follow') {
    const siteUrl = baseOf(baseUrl);
    const withSite = { ...input, title: title || input.title, answer: input.answer, robots, siteUrl };
    if (input.type === 'home') withSite.searchUrl = `${siteUrl}/near?q={q}`;
    const page = describe({ ...withSite, site: SITE });
    return { ...page, robots, indexable: robots.startsWith('index') };
}

function dynamicInput(pathname, title) {
    let m = /^\/foods\/([^/]+)$/.exec(pathname);
    if (m) return { type: 'item', path: pathname, title: title || 'Food', answer: 'See nutrition per serving and per 100 g, typical prices and meal ideas for this food.' };
    m = /^\/boxes\/([^/]+)$/.exec(pathname);
    if (m) return { type: 'item', path: pathname, title: title || 'Food box', answer: 'Read what this food box costs and what its plans include, from its own pages.' };
    m = /^\/recalls\/([^/]+)$/.exec(pathname);
    if (m) return { type: 'item', path: pathname, title: title || 'Food recall', answer: 'Read the FDA food recall report for this product: what was recalled, why, and where it was sold.' };
    m = /^\/recipes\/library\/([^/]+)$/.exec(pathname);
    if (m) return { type: 'item', path: pathname, title: title || 'Recipe', answer: 'A budget recipe from our food list: ingredients, steps, what to buy and its typical cost.' };
    return null;
}

/** Describe one page path (query already stripped by the caller). Unknown public paths fall back to a plain item. */
function describePage({ path = '/', baseUrl = DEFAULT_BASE, title = null, robots = 'index, follow' } = {}) {
    const pathname = (String(path || '/').split('?')[0] || '/').replace(/\/+$/, '') || '/';
    const staticInput = BY_PATH[pathname];
    if (staticInput) return build(staticInput, baseUrl, title || staticInput.title, robots);
    const dynamic = dynamicInput(pathname, title);
    if (dynamic) return build(dynamic, baseUrl, title || dynamic.title, robots);
    return build({
        type: 'item', path: pathname, title: title || 'OpenVibe.Food',
        answer: 'Find food help, budget meals and grocery prices on OpenVibe.Food.',
    }, baseUrl, title || 'OpenVibe.Food', robots);
}

const STATIC_ORDER = Object.freeze([
    ['/', { changefreq: 'weekly', priority: 1.0 }],
    ['/near', { changefreq: 'weekly', priority: 0.9 }],
    ['/plan', { changefreq: 'weekly', priority: 0.9 }],
    ['/foods', { changefreq: 'weekly', priority: 0.8 }],
    ['/recalls', { changefreq: 'daily', priority: 0.8 }],
    ['/boxes', { changefreq: 'weekly', priority: 0.8 }],
    ['/delivery', { changefreq: 'weekly', priority: 0.7 }],
    ['/updates', { changefreq: 'daily', priority: 0.5 }],
]);

/** Every sitemap/llms-full entry derived from descriptions; data dates are caller-supplied lastmod hints. */
function entries({ baseUrl = DEFAULT_BASE, updated = null, recalls = [], recipes = [] } = {}) {
    const base = baseOf(baseUrl);
    const out = [];
    for (const [path, hints] of STATIC_ORDER) {
        out.push({ path, page: describePage({ path, baseUrl: base }), hints, lastmod: updated });
    }
    for (const f of foods.FOODS) {
        out.push({
            path: `/foods/${f.slug}`, page: describePage({ path: `/foods/${f.slug}`, baseUrl: base, title: f.name }),
            hints: { changefreq: 'monthly', priority: 0.5 }, lastmod: updated,
        });
    }
    for (const x of recalls || []) {
        const path = `/recalls/${x.recall_number}`;
        out.push({
            path, page: describePage({ path, baseUrl: base, title: `Recall: ${String(x.product || x.recall_number).slice(0, 70)}` }),
            hints: { changefreq: 'weekly', priority: 0.6 },
            lastmod: x.reported_on ? String(x.reported_on).slice(0, 10) : null,
        });
    }
    for (const x of recipes || []) {
        const path = `/recipes/library/${x.slug}`;
        out.push({
            path, page: describePage({ path, baseUrl: base, title: x.title }),
            hints: { changefreq: 'monthly', priority: 0.6 },
            lastmod: x.reviewed_at || x.created_at ? String(x.reviewed_at || x.created_at).slice(0, 10) : null,
        });
    }
    return out;
}

function sitemapEntries(opts = {}) {
    return entries(opts).map(({ page, hints, lastmod }) => ({
        ...page.sitemap,
        ...(lastmod ? { lastmod } : {}),
        ...hints,
    }));
}

/** The described public pages as absolute URLs for llms-full.txt. */
function llmsPages(opts = {}) {
    return entries(opts).map(({ page }) => ({ url: page.url, title: page.title, text: page.answer }));
}

module.exports = { SITE, DEFAULT_BASE, STATIC_INPUTS, describePage, entries, sitemapEntries, llmsPages };
