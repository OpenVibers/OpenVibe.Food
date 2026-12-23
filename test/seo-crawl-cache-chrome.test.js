'use strict';

const assert = require('node:assert/strict');
const h = require('openvibe-shared/browser-harness');
const { boot } = require('./helpers/boot');

(async () => {
    const t = await boot();
    let browser;
    try {
        browser = await h.launch({ args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
        // A fresh context per order tests true HTTP cache hits without a previous order warming it.
        for (const order of [['html', 'markdown'], ['markdown', 'html']]) {
            const context = await browser.newContext();
            const page = await h.openPage(browser, context, { width: 390, height: 844 });
            try {
                await page.send('Network.enable');
                await page.send('Network.setCacheDisabled', { cacheDisabled: false });
                await page.goto(t.base + '/recipes');
                for (const route of ['/boxes?kind=meat', '/boxes/everyplate']) {
                    const seen = await page.evaluate(`(async () => {
                        const seen = [];
                        for (const type of ${JSON.stringify([...order, ...order])}) {
                            const r = await fetch(${JSON.stringify(route)}, { headers: { Accept: 'text/' + type } });
                            seen.push([r.status, r.headers.get('content-type').split(';')[0]]);
                            await r.text();
                        }
                        return seen;
                    })()`);
                    assert.deepEqual(seen, [...order, ...order].map(type => [200, 'text/' + type]), `${route}, ${order.join(' then ')}`);
                }
            } finally {
                await page.close();
                await context.dispose();
            }
        }
        process.stdout.write('Chromium cache: HTML and Markdown in both orders passed\n');
    } finally {
        if (browser) await browser.close();
        await t.close();
    }
})().catch((err) => { process.stderr.write((err.stack || String(err)) + '\n'); process.exitCode = 1; });
