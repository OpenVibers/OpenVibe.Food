'use strict';
// Food's request analytics is the SDK's forService (its long test lives in OpenVibe.SDK). This checks only Food's
// wiring: off in a drill, mounted before the first route, labels carry Food's mount prefixes, the ingest bearer is
// Food's own service token for network.analytics.ingest, no account and no raw address, and the stop runs last.
const assert = require('assert');
const http = require('http');
const { boot, check, done } = require('./helpers/boot');
const { createLifecycle } = require('../server/index');

(async () => {
    const batches = [];
    const ingest = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => { batches.push({ auth: req.headers.authorization, ...JSON.parse(Buffer.concat(chunks).toString()) }); res.writeHead(202); res.end(); });
    });
    await new Promise((r) => ingest.listen(0, '127.0.0.1', r));
    process.env.ANALYTICS_INGEST_URL = `http://127.0.0.1:${ingest.address().port}/api/v1/analytics/ingest`;
    process.env.ANALYTICS_VISITOR_KEY = Buffer.alloc(32, 7).toString('base64url');

    await check('a restore drill counts nothing', async () => {
        const t = await boot({ env: { FOOD_DRILL: '1' } });
        try { assert.strictEqual(t.ctx.traffic, null); } finally { await t.close(); }
    });

    await check('requests are counted under their route templates, and the stop is the last close step', async () => {
        const t = await boot();
        try {
            assert.ok(t.ctx.traffic, 'configured: mounted');
            const headers = { 'x-forwarded-for': '203.0.113.9' };
            await t.get('/openapi.json', { headers });
            await t.get('/api/v1/plans/plan-secret-id', { headers });
            const me = await t.get('/auth/me', { headers, as: { id: 'usr_cook1', subject: 'usr_cook1', username: 'cook', display_name: 'Cook' } });
            assert.strictEqual(me.status, 200);

            const order = [];
            const ctx = {
                keys: { client: { stop: () => order.push('keys') } }, telemetry: { stop() {} },
                s: { close: () => order.push('store') }, traffic: { stop: () => order.push('traffic') },
            };
            await createLifecycle({ ctx, exit() {}, signals: false, timers: [], extra: [() => order.push('extra')] }).stop();
            assert.deepStrictEqual(order, ['keys', 'store', 'extra', 'traffic']);

            await t.ctx.traffic.stop();
            const events = batches.flatMap((b) => b.events);
            const routes = events.map((e) => e.route);
            // /openapi.json is the app's first route: it is counted only when the collector is mounted ahead of it.
            assert.deepStrictEqual(routes.sort(), ['/api/v1/plans/:id', '/auth/me', '/openapi.json'], routes.join(','));
            assert.ok(events.every((e) => e.site === 'openvibe.food' && e.account === null && e.visitor), JSON.stringify(events[0]));
            const claims = JSON.parse(Buffer.from(batches[0].auth.split(' ')[1].split('.')[1], 'base64url').toString());
            assert.strictEqual(claims.sub, 'svc:food');
            assert.deepStrictEqual(claims.cap, ['network.analytics.ingest']);
            const sent = JSON.stringify(batches.map((b) => b.events));
            assert.ok(!sent.includes('203.0.113.9') && !sent.includes('usr_cook1') && !sent.includes('plan-secret-id'), 'no raw address, account or id');
        } finally { await t.close(); }
    });

    await new Promise((r) => ingest.close(r));
    done();
})();
