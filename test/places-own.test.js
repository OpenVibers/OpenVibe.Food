'use strict';
/**
 * "Food near you" asks our own places index first (OpenVibe.Sources, OV_PLACES_URL), and a public Overpass server only when it cannot answer. On
 * 2026-12-07 all three public servers failed at once and nobody could find a food bank. Stand-ins for both; nothing here calls the real ones.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { startOsm } = require('./helpers/osm');
const { load } = require('../server/config');

(async () => {
    const own = await startOsm(), open = await startOsm();
    const t = await boot({ env: { ...open.env, FOOD_NOMINATIM_URL: open.url, FOOD_OVERPASS_URL: `${open.url}/api/interpreter`, FOOD_OVERPASS_FALLBACK_URLS: '', OV_PLACES_URL: `${own.url}/api/interpreter`, FOOD_OSM_MIN_INTERVAL_MS: '1' } });
    const asked = (osm) => osm.requests.filter((r) => r.path === '/api/interpreter').length;
    const near = (lat) => t.get(`/api/v1/places?lat=${lat}&lon=-89.65&kind=foodbank`);
    try {
        await check('our own index answers, and no public server learns where the person is', async () => {
            const r = await near(39.78);
            assert.strictEqual(r.status, 200, r.text);
            assert.strictEqual(r.json().results.length, 4);
            assert.deepStrictEqual([asked(own), asked(open)], [1, 0]);
        });
        await check('it cannot answer: the public server does, and the next search asks our own first again', async () => {
            own.state.overpassFail = true;
            assert.strictEqual((await near(39.79)).status, 200);
            assert.deepStrictEqual([asked(own), asked(open)], [2, 1]);
            own.state.overpassFail = false;
            assert.strictEqual((await near(39.8)).status, 200);
            assert.deepStrictEqual([asked(own), asked(open)], [3, 1]);
        });
        await check('production asks ours by default, and no site of ours asks overpass-api.de: its policy excludes websites', () => {
            const osm = load({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x/y', BASE_URL: 'https://openvibe.food' }).osm;
            assert.strictEqual(osm.placesUrl, 'http://127.0.0.1:4720/internal/places/interpreter');
            assert.ok(osm.overpassUrls.length >= 2 && osm.overpassUrls.every((u) => !u.includes('overpass-api.de')), String(osm.overpassUrls));
        });
    } finally {
        await t.close(); await own.close(); await open.close();
    }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
