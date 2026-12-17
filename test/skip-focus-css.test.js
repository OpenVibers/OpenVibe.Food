'use strict';
const assert=require('assert'); const fs=require('fs');
const css=fs.readFileSync(__dirname+'/../public/css/app.css','utf8');
assert.match(css, /\.skip:focus[^}]*position: fixed/s);
assert.match(css, /\.skip:focus[^}]*top: 12px/s);
console.log('skip-focus-css: ok');
