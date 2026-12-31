'use strict';
/**
 * Views on recipes, places, food boxes, foods and recalls (the owner, 12-25: "add the views feature to everything else
 * … so we can see how many engagement"). The one view system there is: openvibe-shared/ov-views.js counts in
 * OpenVibe.Media's view store; Food keeps no counter of its own. The navbar loads ov-views.js on any page that has one
 * of these marks.
 *
 *   recipeRef(x)   'food:recipe:<id>' for a published library recipe, null for a hidden one (not public: not counted, says nothing)
 *   placeRef(p)    'food:place:osm-<type>-<id>' for an OpenStreetMap place
 *   boxRef(b)      'food:box:<slug>' for a food box (server/food/boxes.js): its slug is its id, fixed in the code
 *   foodRef(f)     'food:food:<slug>' for a food in the food list (server/food/foods.js): its slug is its id, fixed in the code
 *   recallRef(x)   'food:recall:<number>' for an FDA recall report, null for anything that is not one of its numbers
 *                  (the number's own shape, server/food/recalls.js: a ref is only ever built from a number Food keeps)
 *   cardAttr(ref)  data-ov-view="…" for a card's own element (an impression: half on screen for a second, once a page)
 *   cardCount(ref) the place in a card's meta line that ov-views.js fills with the eye and the card's number
 *   pageCount(ref) the same place standing on its own, for a page's header (no impression: the page counts an open)
 *                  Both are empty for a null ref, and stay empty while the number is not known (never a 0).
 *
 * One item has one ref on every card and page, and the recipe feed hands the same ref to the sites that show it. A page
 * that shows one item passes its ref as `viewOpen` to the layout, which writes data-ov-view-open on <main>.
 *
 * Its style is one rule in public/css/app.css (.food-views): ov-views.js adds .ov-view-count once it has filled the
 * place with the eye and the number, in the meta line's own size and colour, and only then the dot before it shows,
 * with a no-break space before it (a plain space would collapse at the start of the inline-flex count). The rule is
 * written short and its notes stay here, since the home page's stylesheet sits at its size budget
 * (test/perf-budget.test.js).
 */
const { raw, esc } = require('./html');
const { NUMBER_RE } = require('../food/recalls');

const recipeRef = (x) => (x && x.id && x.status === 'published' ? `food:recipe:${x.id}` : null);
const placeRef = (p) => (p && /^osm-(?:node|way|relation)-\d+$/.test(String(p.id || '')) ? `food:place:${p.id}` : null);
const boxRef = (b) => (b && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(b.slug || '')) ? `food:box:${b.slug}` : null);
const foodRef = (f) => (f && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(f.slug || '')) ? `food:food:${f.slug}` : null);
const recallRef = (x) => (x && NUMBER_RE.test(String(x.recall_number || '')) ? `food:recall:${x.recall_number}` : null);
const cardAttr = (ref) => raw(ref ? ` data-ov-view="${esc(ref)}"` : '');
const cardCount = (ref) => raw(ref ? '<span class="food-views" data-ov-view-count></span>' : '');
const pageCount = (ref) => raw(ref ? `<span class="food-views" data-ov-view-count="${esc(ref)}"></span>` : '');

module.exports = { recipeRef, placeRef, boxRef, foodRef, recallRef, cardAttr, cardCount, pageCount };
