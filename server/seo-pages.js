'use strict';
/**
 * One description per public OpenVibe.Food page (openvibe-shared/seo-types): the head, JSON-LD, Markdown twin
 * links, llms.txt line and sitemap entry come from the same object. Answers are plain sentences under 160
 * characters; tests assert `problems` is empty and every indexable page renders its described head.
 */
const { describe } = require('openvibe-shared/seo-types');
const foods = require('./food/foods');
const boxes = require('./food/boxes');

const SITE = 'food';
const DEFAULT_BASE = 'https://openvibe.food';
const baseOf = (baseUrl) => String(baseUrl || DEFAULT_BASE).replace(/\/+$/, '') || DEFAULT_BASE;
const money = (n) => `$${Number(n).toFixed(2)}`;
const cleanText = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max).trim();
const fitText = (s, max) => String(s).length <= max ? s : `${String(s).slice(0, Math.max(1, max - 1)).replace(/\s+\S*$/, '')}…`;

/** The data a food page has always shown, kept in its one-sentence crawler answer. */
function foodAnswer(f) {
    const price = f.price != null
        ? `costs ${money(f.price)} to ${money(f.price_max == null ? f.price : f.price_max)} a pack`
        : 'has no typical price listed';
    const serving = f.cost_per_serving != null ? `, or ${money(f.cost_per_serving)} a serving` : '';
    return fitText(`${f.name} ${price}${serving}. See the facts for one serving and 100 g.`, 160);
}

/** One food box's own stated price and product name, without making a missing price up. */
function boxAnswer(b) {
    const price = b.price ? boxes.priceLine(b.price) : null;
    const line = price ? `Cost: ${price}.` : (b.unreadable ? 'Prices are not listed.' : 'Check its plans for prices.');
    return fitText(`${b.name} food box. ${line} See plans and diets.`, 160);
}

/** A checked recipe's own cost, time and servings. */
function recipeAnswer(x) {
    const meta = [
        x.serves ? `Serves ${x.serves}` : null,
        x.minutes ? `About ${x.minutes} min` : null,
        x.cost != null ? `${money(x.cost)}${x.cost_partial ? '+' : ''} to buy` : null,
    ].filter(Boolean).join(' · ');
    const tail = '. A budget recipe from the food list.';
    const suffix = meta ? `: ${meta}` : '';
    const title = fitText(cleanText(x.title || 'Recipe', 120), Math.max(12, 160 - suffix.length - tail.length));
    return fitText(`${title}${suffix}${tail}`, 160);
}

/** A recall's product name and reason, in plain sentences that keep their actual words. */
function recallTitle(x) {
    return `Recall: ${cleanText((x && (x.product || x.recall_number)) || 'Food recall', 100)}`;
}
const RECALL_SIGNAL = /\b(?:undeclared|may contain|allergen\w*|contaminat\w*|salmonella|listeria|e\.\s*coli|botulism|foreign material|foreign objects?)\b/i;
const RECALL_SENTENCES = new Intl.Segmenter('en', { granularity: 'sentence' });

// A label review or an injury disclaimer does not name the reason for a recall. Prefer
// concrete source facts and keep the language expressing uncertainty or a negative finding.
const MATERIAL = '(?:plastic|glass|metal|wood|rubber)';
const MATERIALS = `${MATERIAL}\\b(?:\\s*(?:,\\s*(?:and\\s+)?|(?:and|or)\\s+)${MATERIAL}\\b)*`;
const FRAGMENT = '(?:pieces?|fragments?|shards?|shavings?)';
const RECALL_ENTITY = new RegExp(
    `\\b(?:salmonella|listeria|e\\.\\s*coli|botulism|hard(?:\\s+[a-z-]+){0,2}\\s+plastic|`
    + `${FRAGMENT}\\s+of\\s+(?:[a-z-]+\\s+){0,3}${MATERIALS}|${MATERIALS}\\s+${FRAGMENT})\\b`, 'gi',
);
const ALLERGEN = '(?:tree nuts?|peanuts?|milk|eggs?|wheat|soy(?:beans?)?|sesame|fish|shellfish|crustaceans?|almonds?|walnuts?|cashews?|hazelnuts?|pistachios?|pecans?)';
const ALLERGEN_LIST = `${ALLERGEN}\\b(?:\\s*(?:,\\s*(?:(?:and|or)\\s+)?|(?:and|or)\\s+|/\\s*)${ALLERGEN}\\b)*`;
const RECALL_ALLERGEN = new RegExp(
    `\\b(?:(?:may|might|could) contain(?: traces of)?(?: undeclared)?|(?:contains?|contained) undeclared|undeclared)\\s+${ALLERGEN_LIST}`, 'gi',
);
const PACKAGE_LABEL = '(?:package label|ingredients? list|packaging|package|label)';
const RECALL_LABEL = new RegExp(
    `\\b(?:${ALLERGEN_LIST}(?:\\s+|,\\s*(?:which|that)\\s+)(?:(?:was|were|is|are)\\s+)?not\\s+(?:listed|declared)(?:\\s+(?:on|in)\\s+(?:the\\s+)?${PACKAGE_LABEL}\\b)?|`
    + `(?:the\\s+)?${PACKAGE_LABEL}\\s+(?:(?:did|does)\\s+not\\s+|(?:didn|doesn)['’]t\\s+|fail(?:ed|s)\\s+to\\s+)(?:list|declare)\\s+${ALLERGEN_LIST})`, 'gi',
);
const QUALIFIER = /\b(?:may|might|could|possib(?:le|ly)|potential(?:ly)?|suspect(?:ed)?|unconfirmed|not|no)\b/gi;
const REPORT = /\b(?:(?:tests?|testing|inspection)\s+)?(?:found|detected|confirmed|identified|contains?|contained)(?:\s+[a-z-]+){0,2}\s*$/i;
// A few plain words may sit between a hazard and its verb (“Salmonella contamination was ruled out”,
// “Listeria in the dressing was not found”); a conjunction or punctuation ends that reach.
const FILLER = '(?:\\s+(?!(?:and|or|but|while|although|whereas|yet)\\b)[a-z-]+){0,3}?';
const POST_REPORT = new RegExp(`^${FILLER}\\s+(?:(?:was|were|is|are|has been|have been)\\s+)?(?:not\\s+)?(?:found|detected|confirmed|reported|identified)\\b`, 'i');
const NEGATIVE = /\b(?:no|not|unconfirmed)\b/i;
const TENTATIVE = /\b(?:may|might|could|possib(?:le|ly)|potential(?:ly)?|suspect(?:ed)?|unconfirmed)\b/i;
const CANNOT = "(?:cannot|(?:can|could|may|might)\\s+not|can['’]t|couldn['’]t)";
// Keep the exact qualification with the verb, including when the adverb separates auxiliary and action.
const RULE_MODIFIER = '(?:(?:yet|fully|definitively|definitely|conclusively|completely|entirely)\\s+){0,2}';
const PRE_RULE_OUT = new RegExp(`\\b(?:(${CANNOT}|(?:did|does|do)\\s+not|failed\\s+to)\\s+${RULE_MODIFIER}rule|${RULE_MODIFIER}rule[ds]?)\\s+out\\s*$`, 'i');
const POST_NOT_RULED = `(?:${CANNOT}\\s+${RULE_MODIFIER}be|(?:(?:was|were|is|are)\\s+)?not|`
    + `(?:has|have|had)\\s+(?:not\\s+${RULE_MODIFIER}been|yet\\s+to\\s+be)|(?:may|might|could)\\s+${RULE_MODIFIER}be)`;
const POST_POSSIBLE = new RegExp(`^${FILLER}\\s+${POST_NOT_RULED}\\s+${RULE_MODIFIER}ruled\\s+out\\b`, 'i');
const POST_RULED_OUT = new RegExp(`^${FILLER}\\s+(?:(?:was|were|is|are|can\\s+be|(?:has|have|had)\\s+been)\\s+)?${RULE_MODIFIER}ruled\\s+out\\b`, 'i');
// A clause whose own verb completes it (“No injuries were reported and …”) does not carry its “no” past “and”.
const CLAUSE = /;|,\s*(?:and|yet)\s+|\b(?:but|while|although|whereas)\b|(?<=\b(?:reported|found|detected|confirmed|identified|observed|seen)),?\s+and\b/i;
// The next independent finding starts a fresh clause; keep ordinary coordinated hazard lists intact.
const REPORTER = '(?:inspectors?|investigators?|inspections?|tests?|testing|(?:lab(?:oratory)?|quality)\\s+(?:staff|team|tests?|results))';
const NEXT_REPORT = new RegExp(
    `\\band\\s+(?=(?:(?:a|an|the|our)\\s+)?(?:(?:separate|follow-up|internal|routine|independent)\\s+){0,2}${REPORTER}\\s+`
    + `(?:(?:also|later|then)\\s+)?(?:(?:may|might|could)\\s+(?:have\\s+)?|(?:has|have|had)\\s+|(?:did|does|do)\\s+not\\s+)?`
    + `(?:found|find|detect(?:ed)?|confirm(?:ed)?|identif(?:ied|y)|report(?:ed)?|observ(?:ed|e))\\b)`, 'i',
);

function recallFacts(sentence) {
    const match = (pattern, label = false) => [...sentence.matchAll(pattern)]
        .map((m) => ({ start: m.index, end: m.index + m[0].length, label }));
    const matches = [...match(RECALL_ENTITY), ...match(RECALL_ALLERGEN), ...match(RECALL_LABEL, true)]
        .sort((a, b) => a.start - b.start || b.end - a.end);
    const spans = [];
    for (const item of matches) {
        const prev = spans.at(-1);
        const list = prev && !prev.label && !item.label && /^[ ,/]*(?:(?:and|or)[ ,/]*)?$/i.test(sentence.slice(prev.end, item.start));
        if (prev && (item.start <= prev.end || list)) {
            prev.end = Math.max(prev.end, item.end);
            prev.label ||= item.label;
        } else spans.push(item);
    }
    return spans.map(({ start, end, label }, i) => {
        const prefix = sentence.slice(spans[i - 1]?.end || 0, start);
        const context = prefix.split(CLAUSE).at(-1).split(NEXT_REPORT).at(-1);
        const scope = [...context.matchAll(QUALIFIER)][0];
        const reported = REPORT.exec(context);
        const before = PRE_RULE_OUT.exec(context);
        const tail = sentence.slice(end);
        const possibleAfter = POST_POSSIBLE.exec(tail);
        const ruledOutAfter = POST_RULED_OUT.exec(tail);
        const after = possibleAfter || ruledOutAfter || POST_REPORT.exec(tail);
        const left = before || scope ? start - context.length + (before || scope).index : start;
        const right = end + (after?.[0].length || 0);
        const minimum = sentence.slice(left, right);
        const full = reported && !before && !scope && context.length - reported.index <= 32
            ? sentence.slice(start - context.length + reported.index, right) : minimum;
        // “Not listed” describes the label, not whether the product contains an allergen.
        // “Cannot be ruled out” is not a confirmed detection, and is not a ruling-out either.
        const possible = !!(possibleAfter || before?.[1]);
        const negative = !possible && (!!(ruledOutAfter || before)
            || NEGATIVE.test(label ? sentence.slice(left, start) + tail.slice(0, right - end) : minimum));
        return { full, minimum, negative, tentative: possible || TENTATIVE.test(minimum) };
    });
}

function joinRecallFacts(spans) {
    return [...new Set(spans)].join(' … ');
}

/** Choose complete sourced facts before generic review/packaging prose, without rewriting them. */
function recallReason(reason, budget, maxBudget) {
    if (reason.length <= budget) return reason;
    const sentences = Array.from(RECALL_SENTENCES.segment(reason), ({ segment }) => segment.trim());
    const facts = sentences.map((text) => ({ text, spans: recallFacts(text) }));
    const concrete = facts.flatMap(({ spans }) => spans.filter((fact) => !fact.negative));
    if (concrete.length) {
        const complete = facts.filter(({ spans }) => spans.length && spans.every((fact) => !fact.negative)).map(({ text }) => text).join(' ');
        if (complete && facts.every(({ spans }) => !spans.some((f) => f.negative) || spans.every((f) => f.negative)) && complete.length <= budget) return complete;
        const contextual = joinRecallFacts(concrete.map(({ full }) => full));
        if (contextual.length <= budget) return contextual;
        const minimal = joinRecallFacts(concrete.map(({ minimum }) => minimum));
        if (minimal.length <= budget) return minimal;
        if (contextual.length <= maxBudget) return contextual;
        if (minimal.length <= maxBudget) return minimal;
        // When not everything fits, reserve room for confirmed facts before tentative ones,
        // then display the chosen phrases in their original order.
        const kept = new Set();
        for (const fact of [...concrete.filter((f) => !f.tentative), ...concrete.filter((f) => f.tentative)]) {
            if (joinRecallFacts([...kept, fact].map((f) => f.minimum)).length <= maxBudget - 1) kept.add(fact);
        }
        return kept.size ? joinRecallFacts(concrete.filter((fact) => kept.has(fact)).map((f) => f.minimum)) + '…' : 'See the full recall reason';
    }
    const ruledOut = facts.filter(({ spans }) => spans.length);
    if (ruledOut.length) {
        // A ruled-out hazard can be mentioned, but never without the words that ruled it out.
        const safe = ruledOut.find(({ text }) => text.length <= maxBudget);
        return safe?.text || ruledOut.flatMap(({ spans }) => spans)
            .find(({ minimum }) => minimum.length <= maxBudget)?.minimum || 'See the full recall reason';
    }
    return genericRecallExcerpt(sentences, budget);
}

function genericRecallExcerpt(sentences, budget) {
    const hazards = sentences.filter((sentence) => RECALL_SIGNAL.test(sentence));
    const combined = hazards.join(' ');
    if (combined && combined.length <= budget) return combined;

    const sentence = hazards[0] || sentences.at(-1);
    if (sentence.length <= budget) return sentence;
    // A long source sentence is an excerpt, not a rewritten finding. Retain words on both sides of its
    // hazard (including qualifiers); without a recognizable marker, retain the end of the last sentence.
    const marker = sentence.search(RECALL_SIGNAL);
    const tail = sentence.length - budget + 2;
    let start = marker < 0 ? tail : Math.min(tail, Math.max(0, marker - Math.floor(budget / 3)));
    if (start > 0 && sentence[start - 1] !== ' ') {
        const boundary = sentence.indexOf(' ', start) + 1;
        if (boundary > start && boundary < start + budget - 2 && (marker < 0 || boundary <= marker)) start = boundary;
    }
    const omit = start > 0 ? '…' : '';
    const text = sentence.slice(start).replace(/^[\uDC00-\uDFFF]/, '');
    if (text.length <= budget - omit.length) return omit + text;
    const head = text.slice(0, budget - omit.length - 1).replace(/[\uD800-\uDBFF]$/, '');
    // Avoid cutting a word at the end when there is a useful space boundary after the hazard marker.
    const end = head.lastIndexOf(' ');
    return omit + (end > Math.max(0, marker - start) && text[head.length] !== ' ' ? head.slice(0, end) : head) + '…';
}

function recallAnswer(x) {
    const product = cleanText((x && (x.product || x.recall_number)) || 'a food', 240).replace(/_/g, ' ');
    const reason = cleanText(String((x && x.reason) || '').replace(/_/g, ' '), 2000).replace(/[.!?]+$/, '');
    if (!reason) return fitText(`FDA recall for ${product}.`, 160);
    const before = 'FDA recall for ';
    const between = '. It was recalled for: ';
    const room = 160 - before.length - between.length - 1;
    if (reason.length <= room - 16) {
        return `${before}${fitText(product, room - reason.length)}${between}${reason}.`;
    }
    // Compact labels leave space for the hazard and an identifiable product. The public recall number
    // disambiguates long product names whose variants differ beyond the displayed words.
    const number = cleanText(x && x.recall_number, 16);
    const lead = number ? `FDA recall ${number}: ` : 'FDA recall: ';
    const join = '. Reason: ';
    const available = 160 - lead.length - join.length - 1;
    const excerpt = recallReason(reason, available - Math.min(product.length, 58), available - Math.min(product.length, 32)).replace(/[.!?]+$/, '');
    return `${lead}${fitText(product, available - excerpt.length)}${join}${excerpt}.`;
}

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

function build(input, baseUrl = DEFAULT_BASE, title = input.title, robots = 'index, follow', answer = null) {
    const siteUrl = baseOf(baseUrl);
    const withSite = { ...input, title: title || input.title, answer: answer == null ? input.answer : answer, robots, siteUrl };
    if (input.type === 'home') withSite.searchUrl = `${siteUrl}/near?q={q}`;
    const page = describe({ ...withSite, site: SITE });
    if (input.type === 'home') {
        // Keep the shared Organization @id and sameAs, but its long prose alone is a sizeable part of the home
        // HTML; the 16 KiB Brotli budget needs the short description and no disambiguation paragraph.
        page.jsonLd = page.jsonLd.map((node) => {
            if (!node || node['@type'] !== 'Organization') return node;
            const { disambiguatingDescription: _disambiguating, ...rest } = node;
            return { ...rest, description: 'OpenVibe is an open-source, community-run network of websites with one shared account.' };
        });
    }
    return { ...page, robots, indexable: robots.startsWith('index') };
}

function dynamicInput(pathname, title, answer = null) {
    let m = /^\/foods\/([^/]+)$/.exec(pathname);
    if (m) {
        const f = foods.getFood(m[1]);
        return { type: 'item', path: pathname, title: title || (f && f.name) || 'Food',
            answer: answer == null ? (f ? foodAnswer(f) : 'See nutrition per serving and per 100 g, typical prices and meal ideas for this food.') : answer };
    }
    m = /^\/boxes\/([^/]+)$/.exec(pathname);
    if (m) {
        const b = boxes.get(m[1]);
        return { type: 'item', path: pathname, title: title || (b && b.name) || 'Food box',
            answer: answer == null ? (b ? boxAnswer(b) : 'Read what this food box costs and what its plans include, from its own pages.') : answer };
    }
    m = /^\/recalls\/([^/]+)$/.exec(pathname);
    if (m) return { type: 'item', path: pathname, title: title || 'Food recall',
        answer: answer == null ? 'Read the FDA food recall report for this product: what was recalled, why, and where it was sold.' : answer };
    m = /^\/recipes\/library\/([^/]+)$/.exec(pathname);
    if (m) return { type: 'item', path: pathname, title: title || 'Recipe',
        answer: answer == null ? 'A budget recipe from our food list: ingredients, steps, what to buy and its typical cost.' : answer };
    return null;
}

/** Describe one page path (query already stripped by the caller). Unknown public paths fall back to a plain item. */
function describePage({ path = '/', baseUrl = DEFAULT_BASE, title = null, robots = 'index, follow', answer = null } = {}) {
    const pathname = (String(path || '/').split('?')[0] || '/').replace(/\/+$/, '') || '/';
    const staticInput = BY_PATH[pathname];
    if (staticInput) return build(staticInput, baseUrl, title || staticInput.title, robots, answer);
    const dynamic = dynamicInput(pathname, title, answer);
    if (dynamic) return build(dynamic, baseUrl, title || dynamic.title, robots, answer);
    return build({
        type: 'item', path: pathname, title: title || 'OpenVibe.Food',
        answer: 'Find food help, budget meals and grocery prices on OpenVibe.Food.',
    }, baseUrl, title || 'OpenVibe.Food', robots, answer);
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
    // Every food box's own page is indexable (the comparison and query views are not), so it belongs in the sitemap
    // and llms-full too; it carries its own stated price instead of hiding behind the list page.
    for (const b of boxes.BOXES) {
        out.push({
            path: `/boxes/${b.slug}`, page: describePage({ path: `/boxes/${b.slug}`, baseUrl: base, title: b.name }),
            hints: { changefreq: 'monthly', priority: 0.5 }, lastmod: updated,
        });
    }
    // Checked recipes come before the recall history so a long list of recalls can never crowd them out of the
    // bounded llms-full.txt; recalls follow with their own report date.
    for (const x of recipes || []) {
        const path = `/recipes/library/${x.slug}`;
        out.push({
            path, page: describePage({ path, baseUrl: base, title: x.title, answer: recipeAnswer(x) }),
            hints: { changefreq: 'monthly', priority: 0.6 },
            lastmod: x.reviewed_at || x.created_at ? String(x.reviewed_at || x.created_at).slice(0, 10) : null,
        });
    }
    for (const x of recalls || []) {
        const path = `/recalls/${x.recall_number}`;
        out.push({
            path, page: describePage({ path, baseUrl: base, title: recallTitle(x), answer: recallAnswer(x) }),
            hints: { changefreq: 'weekly', priority: 0.6 },
            lastmod: x.reported_on ? String(x.reported_on).slice(0, 10) : null,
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

module.exports = { SITE, DEFAULT_BASE, STATIC_INPUTS, describePage, entries, sitemapEntries, llmsPages, foodAnswer, boxAnswer, recipeAnswer, recallTitle, recallAnswer };
