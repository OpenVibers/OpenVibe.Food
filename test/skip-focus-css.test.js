'use strict';
const assert=require('assert'); const fs=require('fs');
const css=fs.readFileSync(__dirname+'/../public/css/app.css','utf8');
assert.ok(!/\.skip[^{]*\{[^}]*!important/s.test(css), 'Food leaves the shared skip link styles alone');
assert.ok(!/\.ovnav-skip\s*\{/.test(css), 'no site override of the shared skip link');
console.log('skip-focus-css: ok');
