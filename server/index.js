'use strict';

/**
 * OpenVibe.Food — process entry. `node server/index.js`
 * Listens on PORT (4970) behind nginx (deploy/).
 */
const { createApp } = require('./app');
const { gracefulStop } = require('openvibe-sdk/service');
const { startTelemetryRetention } = require('openvibe-sdk/telemetry');

/**
 * The process stop (openvibe-sdk/service): the HTTP drain runs, then the timers clear, the Events subscriptions stop,
 * the JWKS refresher stops and the store closes. Exported so a test can inject `exit` and `signals: false`. `extra` is
 * what the product adds (the Events subscriptions); `timers` defaults to the app's own (ctx.geoPruneTimer) and a test
 * that passes none keeps the skeleton's order.
 */
function createLifecycle({ server, ctx, exit, signals, timers, extra = [] }) {
    const clearTimers = timers || [ctx.geoPruneTimer].filter(Boolean);
    return gracefulStop({
        name: 'OpenVibe.Food', server, deadlineExitCode: 0, exit, signals, deadlineMs: 10_000,
        close: [() => { for (const t of clearTimers) clearInterval(t); }, () => ctx.keys.client.stop(), () => (ctx.analytics ? ctx.analytics.stop() : undefined), async () => { clearInterval(ctx.telemetryTick); if (ctx.retention) await ctx.retention.stop(); if (ctx.telemetry) await ctx.telemetry.stop(); }, () => ctx.s.close(), ...extra],
    });
}

async function start() {
    const { app, ctx } = await createApp();
    const { config } = ctx;

    // Socket activation (2026-10-31): systemd's .socket unit holds the listener across restarts, so a deploy
    // queues requests in the kernel instead of answering 502. Without the socket unit, the usual listen.
    const socketActivated = process.env.LISTEN_FDS === '1' && Number(process.env.LISTEN_PID) === process.pid;
    const server = app.listen(...(socketActivated ? [{ fd: 3 }] : [config.port, config.host]), () => {
        console.log(`[OpenVibe.Food] ${config.nodeEnv} on http://${config.host}:${config.port} (public ${config.baseUrl}) (db ${ctx.s.db.store})`);
    });
    server.keepAliveTimeout = 65_000;
    ctx.keys.client.start();
    // telemetry_samples rows older than 14 days go: a minute after start, then daily (openvibe-sdk/telemetry).
    ctx.retention = startTelemetryRetention({ db: ctx.s.db, log: ctx.log || console, olderThanDays: 14 });
    // The request collector aggregates in memory and has no timer of its own (openvibe-sdk 0.46 createHttpTelemetry):
    // this tick writes each minute's samples; the stop clears it and flushes once more.
    ctx.telemetryTick = setInterval(() => { ctx.telemetry.flush().catch(() => {}); }, 60_000);
    ctx.telemetryTick.unref();

    // Subscribe to the two ADR-033 topics at OpenVibe.Events (idempotent; off without FOOD_EVENTS_URL and
    // FOOD_EVENTS_SECRET). The consumer itself is mounted in server/app.js.
    const subscriptions = require('./events-consumer').startSubscriptions({ config, port: config.port, secret: config.events.secrets[0] || '' });
    // The recipe library writes a theme every six hours (server/food/library.js); off without OpenVibe.AI.
    ctx.library.start();
    ctx.recipeSearch.start();
    // Food recalls, BLS's average prices, USDA ERS's prices and Open Food Facts products follow OpenVibe.Sources'
    // change feed (server/food/recalls.js, server/food/official-prices.js, server/food/usda-prices.js, server/food/off.js).
    ctx.recalls.start();
    ctx.officialPrices.start();
    ctx.usdaPrices.start();
    ctx.off.start();
    // The home's "food near" cities: their area searches refreshed in the background (server/food/near-warm.js).
    ctx.nearWarm.start();
    const extra = [() => { if (subscriptions) subscriptions.stop(); }, () => ctx.library.stop(), () => ctx.recipeSearch.stop(), () => ctx.recalls.stop(), () => ctx.officialPrices.stop(), () => ctx.usdaPrices.stop(), () => ctx.off.stop(), () => ctx.nearWarm.stop()];
    createLifecycle({ server, ctx, extra });
    return { server, ctx };
}

if (require.main === module) {
    start().catch((err) => { console.error('[OpenVibe.Food] failed to start:', err); process.exit(1); });
}

module.exports = { start, createLifecycle };
