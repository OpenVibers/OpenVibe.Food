'use strict';
/**
 * Views on recipes and places (the owner, 12-25: "add the views feature to everything else … so we can see how many
 * engagement"). The one view system there is: openvibe-shared/ov-views.js counts in OpenVibe.Media's view store; Food
 * keeps no counter of its own. The navbar loads ov-views.js on any page that has one of these marks.
 *
 *   recipeRef(x)   'food:recipe:<id>' for a published library recipe, null for a hidden one (not public: not counted, says nothing)
 *   placeRef(p)    'food:place:osm-<type>-<id>' for an OpenStreetMap place
 *   cardAttr(ref)  data-ov-view="…" for a card's own element (an impression: half on screen for a second, once a page)
 *   cardCount(ref) the place in a card's meta line that ov-views.js fills with the eye and the card's number
 *   pageCount(ref) the same place standing on its own, for a page's header (no impression: the page counts an open)
 *                  Both are empty for a null ref, and stay empty while the number is not known (never a 0).
 *
 * One item has one ref on every card and page, and the recipe feed hands the same ref to the sites that show it. A page
 * that shows one item passes its ref as `viewOpen` to the layout, which writes data-ov-view-open on <main>.
 */
const { raw, esc } = require('./html');

const recipeRef = (x) => (x && x.id && x.status === 'published' ? `food:recipe:${x.id}` : null);
const placeRef = (p) => (p && /^osm-(?:node|way|relation)-\d+$/.test(String(p.id || '')) ? `food:place:${p.id}` : null);
const cardAttr = (ref) => raw(ref ? ` data-ov-view="${esc(ref)}"` : '');
const cardCount = (ref) => raw(ref ? '<span class="food-views" data-ov-view-count></span>' : '');
const pageCount = (ref) => raw(ref ? `<span class="food-views" data-ov-view-count="${esc(ref)}"></span>` : '');

module.exports = { recipeRef, placeRef, cardAttr, cardCount, pageCount };
