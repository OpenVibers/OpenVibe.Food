'use strict';
// test/helpers/chrome.js start() leaves nothing in the temp folder when Chrome does not start: the harness owns the
// profile and removes it, and the helper adds no folder of its own. Node stands in for a Chrome that exits at once, so
// this runs with or without a browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'food-chrome-helper-'));
process.env.TMPDIR = tmp; // os.tmpdir() here and in the harness's keeper process
process.env.CHROME_BIN = process.execPath; // "node: bad option: --headless=new", exit 9
const c = require('./helpers/chrome');

(async () => {
    try {
        assert.equal(os.tmpdir(), tmp);
        await assert.rejects(c.start(), /Chrome did not start/);
        assert.deepEqual(fs.readdirSync(tmp), [], 'a Chrome that did not start leaves nothing in the temp folder');
        console.log('chrome-helper: a failed start leaves the temp folder empty');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
