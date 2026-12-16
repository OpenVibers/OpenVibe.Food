'use strict';
// A serving that states its own weight weighs that, so its label and its per-100 g agree (12-16, Codex's UI note #1484:
// Baby Carrots said "3 oz (about 75.6 g)", the 1 lb bag split six ways, while 3 oz is 85 g). A serving with no weight
// ("1/4 cup dry") is the pack shared by its servings, as before; and no food's stated weight is more than 8 % off.
const assert = require('assert');
const { FOODS } = require('../server/food/foods');
const byId = (id) => FOODS.find((f) => f.id === id);
const carrots = byId('baby-carrots');
assert.strictEqual(carrots.serving_grams, 85, '3 oz is 85 g');
assert.strictEqual(carrots.servings, 5, 'a 1 lb bag holds about five 3 oz servings');
assert.strictEqual(carrots.per_100g.kcal, 41, '35 kcal a serving is 41 per 100 g');
const rice = byId('white-rice');
assert.ok(Math.abs(rice.serving_grams - 45.4) < 0.2, 'no stated weight: the pack shared by its servings');
const UNIT = { oz: 28.3495, g: 1, lb: 453.592 };
const off = FOODS.filter((f) => { const m = /^\s*(\d+(?:\.\d+)?)\s*(oz|g|lb)\b/i.exec(f.serving_size || ''); return m && f.serving_grams && Math.abs(Number(m[1]) * UNIT[m[2].toLowerCase()] - f.serving_grams) > 0.5; });
assert.deepStrictEqual(off.map((f) => f.id), [], 'every stated serving weight is the weight used');
console.log('serving-weight-stated: a serving weighs what it says');
