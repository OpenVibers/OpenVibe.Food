'use strict';
// The page arrows of the recipe library and Recall (12-09, UI note #373: "Older" was a bare 61 x 23 px link at the end
// of the list): the pager is styled, each arrow a 44 px target.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'recipes.css'), 'utf8');
const rule = css.match(/\.pager a\s*\{([^}]*)\}/);
assert.ok(rule, 'the pager links are styled');
assert.match(rule[1], /min-height:\s*44px/, 'each arrow is at least 44 px tall');
assert.match(css, /\.pager\s*\{[^}]*display:\s*flex/, 'Newer, the page count and Older sit in one row');
const pages = ['library-routes.js', 'recall-pages.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'server', 'http', f), 'utf8'));
assert.ok(pages.every((src) => src.includes('<nav class="pager"')), 'both lists draw the pager this rule styles');
console.log('pager-targets: the recipe pager arrows are 44 px pills: passed');
