'use strict';
// Task 30 UI notes: the home keeps its location hint, Boxes diet chips reach 44 px, and a food-list title reaches 44 px
// on a phone without changing the desktop table.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const boxes = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'boxes.css'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
const pages = fs.readFileSync(path.join(__dirname, '..', 'server', 'http', 'pages.js'), 'utf8');
assert.match(boxes, /@media \(pointer: coarse\) \{[\s\S]*?\.bx-diets \{ row-gap: 11px; \}/);
assert.match(boxes, /\.bx-diets a \{ position: relative; \}/);
assert.match(boxes, /\.bx-diets a::after \{ content: ''; position: absolute; left: 0; right: 0; top: -6px; bottom: -6px; \}/);
assert.match(app, /@media \(pointer: coarse\) \{[\s\S]*?td\[data-label="Food"\] > a \{ position: relative; \}/);
assert.match(app, /td\[data-label="Food"\] > a::after \{ content: ''; position: absolute; left: 0; right: 0; top: -12px; bottom: -12px; \}/);
assert.match(pages, /placeholder="Town, city or postcode"[^>]*\$\{panel \? raw\(' data-ov-trending="off"'\).*\}/);
console.log('ui-notes-targets: Food location hint, diet chips and food-list titles are fixed');
