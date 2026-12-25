'use strict';

/**
 * OpenVibe.Food configuration. Every value comes from the environment (production: /etc/openvibe/food.env, see
 * .env.example). Only environment variable NAMES appear in code and docs; secrets are never logged.
 *
 * load(env) is pure so tests can build a config without touching process.env.
 */
require('dotenv').config();
const trim = (s) => String(s || '').replace(/\/+$/, '');
const int = (v, def) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : def);

function load(env = process.env) {
    const nodeEnv = env.NODE_ENV || 'development';
    const isProduction = nodeEnv === 'production';
    const port = int(env.PORT, 4970);
    const baseUrl = trim(env.BASE_URL || (isProduction ? 'https://openvibe.food' : `http://localhost:${port}`));
    const networkUrl = trim(env.OV_NETWORK_URL || 'https://openvibe.network');

    return {
        service: 'food',
        port,
        host: env.HOST || '127.0.0.1',
        nodeEnv,
        isProduction,
        baseUrl,
        // FOOD_DRILL: a restore drill reads a restored database; for now it keeps request analytics off.
        drill: /^(1|true|yes|on)$/i.test(String(env.FOOD_DRILL || '')),
        trustProxy: env.TRUST_PROXY != null ? Number(env.TRUST_PROXY) : 2,
        // Per-caller limits (server/http/caller-limits.js): the requests one caller (an app, a person, else an
        // address) may make per minute and per hour. The product's own routes add tighter budgets there.
        limits: {
            minute: Math.max(1, int(env.FOOD_LIMITS_MINUTE, 120)),
            hour: Math.max(1, int(env.FOOD_LIMITS_HOUR, 3000)),
        },

        // PostgreSQL (ADR-035): DATABASE_URL serves (PgBouncer), DATABASE_DIRECT_URL migrates (owner role). In
        // development without DATABASE_URL an embedded PGlite database in data/pglite is used (FOOD_PGLITE_DIR
        // overrides the directory).
        db: { url: env.DATABASE_URL || '', directUrl: env.DATABASE_DIRECT_URL || '', pgliteDir: env.FOOD_PGLITE_DIR || '' },
        valkey: { url: env.VALKEY_URL || '', prefix: env.VALKEY_PREFIX || 'ov:food:' },

        // The two OpenStreetMap services "food near you" stands on (server/food/places.js). Both are open data with
        // published usage policies: Nominatim at most one request a second, Overpass small bounded area queries —
        // server/food/upstream.js paces every call to one host at a time and caches every answer for geoCacheTtlMs.
        // Pantry by barcode (server/food/barcode.js): Open Food Facts asks for an app name and a contact, and about 100
        // product reads a minute; lookups are cached a day and capped at perMinute for the whole service.
        barcode: {
            userAgent: env.FOOD_BARCODE_USER_AGENT || `OpenVibeFood/0.1 (+${baseUrl}; Contact@OpenVibe.Network)`,
            perMinute: Math.max(1, int(env.FOOD_BARCODE_PER_MINUTE, 60)),
        },
        osm: {
            nominatimUrl: trim(env.FOOD_NOMINATIM_URL || 'https://nominatim.openstreetmap.org'),
            // Our own index of OpenStreetMap's places (OpenVibe.Sources server/places/), always asked first: it answers in
            // milliseconds and tells nobody where a person is looking. A 4xx or 5xx means "ask the next one".
            placesUrl: trim(env.OV_PLACES_URL ?? (env.NODE_ENV === 'production' ? 'http://127.0.0.1:4720/internal/places/interpreter' : '')),
            // Then the public Overpass servers that allow websites, in order, each with overpassTryMs of the timeoutMs
            // budget: private.coffee ("any project … including commercial use") and VK Maps. Never overpass-api.de: its
            // policy excludes websites, and on 2026-12-07 it refused us while the other two were down.
            overpassUrls: [...new Set([trim(env.FOOD_OVERPASS_URL || 'https://overpass.private.coffee/api/interpreter'),
                ...String(env.FOOD_OVERPASS_FALLBACK_URLS ?? 'https://maps.mail.ru/osm/tools/overpass/api/interpreter')
                    .split(',').map((u) => trim(u)).filter(Boolean)])],
            overpassTryMs: Math.max(1000, int(env.FOOD_OVERPASS_TRY_MS, 8_000)),
            // Identify to OSM with a contact URL, as both policies require; never a browser User-Agent.
            userAgent: env.FOOD_OSM_USER_AGENT || `OpenVibeFood/0.1 (+${baseUrl})`,
            minIntervalMs: Math.max(0, int(env.FOOD_OSM_MIN_INTERVAL_MS, 1000)),
            timeoutMs: Math.max(1000, int(env.FOOD_OSM_TIMEOUT_MS, 25_000)),
            // After an area query failed, the same query refuses at once for this long (or answers its last result):
            // the next visitor does not wait out the whole budget on servers that just failed.
            retryAfterMs: Math.max(0, int(env.FOOD_OSM_RETRY_AFTER_MS, 180_000)),
            // The home's "food near" cities warmed in the background (server/food/near-warm.js): how often (0 = off),
            // and the budget of each area query there, off any visitor's path.
            nearWarmMs: Math.max(0, int(env.FOOD_NEAR_WARM_MS, 6 * 60 * 60 * 1000)),
            nearWarmBudgetMs: Math.max(1000, int(env.FOOD_NEAR_WARM_BUDGET_MS, 150_000)),
            cacheTtlMs: Math.max(60_000, int(env.FOOD_GEO_CACHE_TTL_MS, 7 * 24 * 60 * 60 * 1000)),
            defaultRadiusKm: 8,
            maxRadiusKm: 50,
            maxResults: 60,
        },

        // OpenVibe.Network: SSO (OAuth2 authorization server with PKCE) and its JWKS.
        networkUrl,
        networkInternalUrl: trim(env.OV_NETWORK_INTERNAL_URL || 'http://127.0.0.1:4000'),
        // OpenVibe.Search's owner API (server/food/search-index.js): the checked library recipes as documents. Unset: off.
        search: { url: trim(env.FOOD_SEARCH_URL || '') },
        // OpenVibe.Sources (server/food/recalls.js): the FDA's food recall reports, read from its food category with
        // this service's token (sources.item.read). Food never calls the FDA itself. Empty: off.
        sources: { internalUrl: trim(env.OV_SOURCES_INTERNAL_URL == null ? 'http://127.0.0.1:4720' : env.OV_SOURCES_INTERNAL_URL) },
        // OpenVibe.Chat (server/food/household-chat.js): a household's room, made as its owner through Chat's room API.
        // `internalUrl` is where this service calls it (the loopback address in production), `publicUrl` what people open.
        chat: { internalUrl: trim(env.FOOD_CHAT_INTERNAL_URL || 'http://127.0.0.1:4400'), publicUrl: trim(env.FOOD_CHAT_PUBLIC_URL || 'https://openvibe.chat') },
        networkIssuer: trim(env.OV_NETWORK_ISSUER || networkUrl),
        // The audience this service's app, agent and service tokens carry.
        audience: env.FOOD_AUDIENCE || 'openvibe.food',
        oauth: {
            clientId: env.OV_OAUTH_CLIENT_ID || 'food',
            clientSecret: env.OV_OAUTH_CLIENT_SECRET || '',
            redirectUri: env.OV_OAUTH_REDIRECT_URI || `${baseUrl}/auth/callback`,
            scope: 'profile',
            sessionAudience: env.OV_SESSION_AUDIENCE || 'openvibe.network',
        },
        cookies: { secure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProduction },

        // OpenVibe.AI → Food (recipes from the pantry). Unset means the feature is off: POST /api/v1/recipes/suggest
        // answers 503 food.ai_off. When set, Food calls the food.suggest_recipes workflow with its own service token
        // (server/food/recipes.js).
        aiUrl: trim(env.OV_AI_INTERNAL_URL || ''),

        // OpenVibe.Coupons and OpenVibe.Reviews (server/food/box-links.js): a food box's codes and score, read from their
        // public APIs when a box is shown. Production reads them on the loopback; elsewhere they are off unless set.
        boxLinks: {
            couponsUrl: trim(env.FOOD_COUPONS_URL == null ? (isProduction ? 'http://127.0.0.1:4850' : '') : env.FOOD_COUPONS_URL),
            reviewsUrl: trim(env.FOOD_REVIEWS_URL == null ? (isProduction ? 'http://127.0.0.1:4830' : '') : env.FOOD_REVIEWS_URL),
        },

        // OpenVibe.Events → this service (server/events-consumer.js). The secret signs a delivery (comma-separated
        // for rotation, 32+ characters each); unset turns POST /internal/events off (503). The url is where the
        // network.account.export_requested and network.account.deleted subscriptions are created at boot, off when
        // unset. Both topics are ADR-033: account export and deletion (server/identity/account-data.js).
        events: {
            secrets: String(env.FOOD_EVENTS_SECRET || '').split(',').map((x) => x.trim()).filter(Boolean),
            url: trim(env.FOOD_EVENTS_URL || env.EVENTS_URL || ''),
            endpoint: env.FOOD_EVENTS_ENDPOINT || '',
        },
    };
}

module.exports = { load };
