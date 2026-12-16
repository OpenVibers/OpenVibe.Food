'use strict';
// A filter's label stays with its picker when the row wraps (12-16, Codex's UI note #1262: at 390 px /recalls put "How
// serious" and "Company's state" at the far right of one row and their pickers at the left of the next; /foods did the
// same with Group). Each label and its control are one .ff-field. Checked on production with the served HTML rewritten
// the same way: each label sits above its own picker.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const field = (src, id) => assert.match(src, new RegExp(`<div class="ff-field"><label for="${id}">[^<]*</label><(input|select) id="${id}"`), id);
const recalls = read('server', 'http', 'recall-pages.js');
['rq', 'rclass', 'rstate'].forEach((id) => field(recalls, id));
const foods = read('server', 'http', 'pages.js');
['q', 'group'].forEach((id) => field(foods, id));
assert.match(read('public', 'css', 'app.css'), /\.ov-form \.ff-field \{ display: grid; gap: 4px; min-width: 0; \}/);
console.log('filter-label-with-picker: each label stays with its picker');
