'use strict';
// Foods sit in a group that fits and say what their serving weighs (12-16, Codex's UI notes #1432 and #1431):
// - Instant Coffee was filed under Grains: it is a Drink, a group with no daily minimum, so a plan never adds it;
// - Mac & Cheese said "1 cup prepared (about 68.5 g)" from the 206 g box: 68.5 g is the dry mix, so it says so.
const assert = require('assert');
const foods = require('../server/food/foods');

const all = foods.FOODS || (typeof foods.list === 'function' ? foods.list() : []);
const byId = (id) => all.find((f) => f.id === id);
const coffee = byId('instant-coffee');
assert.ok(coffee, 'instant coffee is listed');
assert.strictEqual(coffee.group, 'drinks');
assert.strictEqual(coffee.group_name, 'Drinks');
const mac = byId('mac-cheese');
assert.strictEqual(mac.serving_size, '2.5 oz dry (about 1 cup prepared)', 'the serving weight is the dry mix, and says so');
assert.ok(Math.abs(mac.serving_grams - 70.9) < 1, `the stated 2.5 oz, about 70.9 g a serving (${mac.serving_grams})`);
console.log('food-groups-right: coffee is a drink, and mac & cheese weighs its dry mix');
