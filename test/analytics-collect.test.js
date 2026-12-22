'use strict';
/**
 * Server request analytics wiring (plan-analytics-1219 P1, Food): with ANALYTICS_INGEST_URL unset the
 * collector builder returns null and nothing is mounted; configured, requests are counted with the
 * service token scoped network.analytics.ingest, visitors are salted hashes (never a raw address) and
 * no account is named; a half-configured env (ingest without a visitor key) stays off instead of
 * throwing at boot.
 */
const assert = require('assert');
const http = require('http');
const express = require('express');
const { createAnalyticsCollector } = require('../server/analytics');

const VISITOR_KEY = Buffer.alloc(32, 23).toString('base64url');
const CONFIG = { baseUrl: 'https://openvibe.food', oauth: { clientId: 'food', clientSecret: 'shh' }, networkInternalUrl: 'http://network.test' };
const silent = { warn() {}, log() {}, error() {} };

function fakeFetch(calls) {
    return async (url, init = {}) => {
        const u = String(url);
        if (u.includes('/oauth/token')) {
            calls.tokens.push({ url: u, body: String(init.body || '') });
            return new Response(JSON.stringify({ access_token: 'svc-token-1', expires_in: 300 }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        calls.ingest.push({
            url: u,
            auth: init.headers && typeof init.headers.get === 'function' ? init.headers.get('authorization') : (init.headers || {}).authorization,
            body: JSON.parse(String(init.body || '{}')),
        });
        return new Response(null, { status: 202 });
    };
}

function builder(over = {}) {
    return createAnalyticsCollector({ config: CONFIG, log: silent, ...over });
}

async function get(port, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        }).on('error', reject);
    });
}

(async () => {
    const saved = { url: process.env.ANALYTICS_INGEST_URL, key: process.env.ANALYTICS_VISITOR_KEY };
    try {
        delete process.env.ANALYTICS_INGEST_URL;
        delete process.env.ANALYTICS_VISITOR_KEY;
        assert.strictEqual(builder(), null, 'no ingest URL: no collector');

        const warns = [];
        process.env.ANALYTICS_INGEST_URL = 'https://network.test/api/v1/analytics/ingest';
        assert.strictEqual(createAnalyticsCollector({ config: CONFIG, log: { warn: (m) => warns.push(String(m)), log() {}, error() {} } }), null, 'ingest without a visitor key: no collector');
        assert.ok(warns.length >= 1, 'the half-configured env is logged');

        process.env.ANALYTICS_VISITOR_KEY = VISITOR_KEY;
        const noCredsWarnings = [];
        const ingestEnv = { ANALYTICS_INGEST_URL: 'https://network.test/api/v1/analytics/ingest', ANALYTICS_VISITOR_KEY: VISITOR_KEY };
        assert.strictEqual(createAnalyticsCollector({
            config: { ...CONFIG, oauth: { clientId: 'food', clientSecret: '' } }, fetchImpl: () => { throw new Error('no fetch'); },
            env: ingestEnv, log: { warn: (m) => noCredsWarnings.push(String(m)), log() {}, error() {} },
        }), null, 'missing OAuth secret: no collector mounted');
        assert.ok(noCredsWarnings.length >= 1, 'missing service credentials are warned about');
        assert.strictEqual(createAnalyticsCollector({
            config: { ...CONFIG, networkInternalUrl: '' }, fetchImpl: () => { throw new Error('no fetch'); },
            env: ingestEnv, log: silent,
        }), null, 'missing Network internal URL: no collector mounted');
        const calls = { tokens: [], ingest: [] };
        const collector = builder({ fetchImpl: fakeFetch(calls) });
        assert.ok(collector, 'configured env: collector built');
        const app = express();
        app.use(collector);
        app.get('/api/v1/foods/:slug', (req, res) => res.send('ok'));
        const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
        try {
            assert.strictEqual(await get(server.address().port, '/api/v1/foods/lentils'), 200);
            await collector.flush();
            await collector.stop();
        } finally { server.close(); }
        assert.strictEqual(calls.tokens.length, 1, 'one service token fetched');
        assert.ok(calls.tokens[0].body.includes('network.analytics.ingest'), `token scoped to ingest: ${calls.tokens[0].body}`);
        assert.strictEqual(calls.ingest.length, 1, 'one ingest batch');
        assert.strictEqual(calls.ingest[0].url, 'https://network.test/api/v1/analytics/ingest');
        assert.strictEqual(calls.ingest[0].auth, 'Bearer svc-token-1');
        const events = calls.ingest[0].body.events;
        assert.strictEqual(events.length, 1, 'one event in the batch');
        const [e] = events;
        assert.strictEqual(e.site, 'openvibe.food', 'canonical host (the collector rejects short site names)');
        assert.strictEqual(e.route, '/api/v1/foods/:slug', 'route template, not the requested slug');
        assert.strictEqual(e.method, 'GET');
        assert.strictEqual(e.status, 200);
        assert.match(e.visitor, /^[0-9a-f]{64}$/, 'visitor is a salted hash');
        assert.strictEqual(e.account, null, 'no account named by the collector alone');
        assert.ok(!JSON.stringify(calls.ingest[0].body).includes('127.0.0.1'), 'no raw address in the batch');
        console.log('analytics-collect: env-gated Food collector sends one hashed, unaccounted event with its scoped token; unset or half-configured stays off');
    } finally {
        if (saved.url === undefined) delete process.env.ANALYTICS_INGEST_URL; else process.env.ANALYTICS_INGEST_URL = saved.url;
        if (saved.key === undefined) delete process.env.ANALYTICS_VISITOR_KEY; else process.env.ANALYTICS_VISITOR_KEY = saved.key;
    }
})().catch((e) => { console.error(e); process.exit(1); });
