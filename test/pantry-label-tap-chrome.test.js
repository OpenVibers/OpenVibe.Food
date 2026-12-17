'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const h = require('openvibe-shared/browser-harness');
if (!h.findChrome()) throw new Error('Chrome is required for pantry-label-tap-chrome');
(async () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'public/css/pantry.css'), 'utf8');
    const html = `<!doctype html><meta name="viewport" content="width=device-width"><style>${css}</style><form class="pantry"><label class="pantry-item"><input type="checkbox"> Have it</label><div class="pantry-photo-kind"><label><input type="radio" name="k" checked> Front</label><label><input type="radio" name="k"> Back</label></div></form>`;
    const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ov-food-')) });
    try {
        const ctx = await browser.newContext();
        const p = await h.openPage(browser, ctx, { width: 390, height: 844 });
        await p.goto('data:text/html,' + encodeURIComponent(html));
        const out = JSON.parse(await p.evaluate(`JSON.stringify([...document.querySelectorAll('.pantry-item, .pantry-photo-kind label')].map(e => { const r=e.getBoundingClientRect(); return { h:r.height, text:e.textContent.trim(), hit: (document.elementFromPoint(r.left+r.width/2, r.top+r.height/2)?.closest('label')||{}).textContent?.trim() === e.textContent.trim() }; }))`));
        for (const o of out) { assert.ok(o.h >= 44, `label height ${o.h}`); assert.ok(o.hit, 'label hit'); }
        await p.close();
        console.log('pantry-label-tap-chrome: ok ' + out.map(o => o.h.toFixed(1)).join(','));
    } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
