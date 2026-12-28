'use strict';

/**
 * What OpenVibe.Food keeps in its own database (migrations/0002_food.sql): the cache in front of the two OpenStreetMap
 * services, saved meal plans and a person's pantry list. Every function takes the store (server/db.js createStore)
 * first; nothing here is a secret, and the cache body is only ever an upstream answer, never a person's data.
 */

const crypto = require('crypto');

const PLAN_LIST_LIMIT = 50;
const RECIPE_SUGGESTION_LIST_LIMIT = 20;

const parse = (v) => (v == null ? null : typeof v === 'string' ? JSON.parse(v) : v);

// ── food_geo_cache ───────────────────────────────────────────
/** A cached upstream answer that has not expired, or null. */
// An expired answer is kept this long after its TTL, only to stand in when OpenStreetMap is not answering (stale).
const STALE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
async function cacheGet(s, key, { stale = false } = {}) {
    const row = await s.db.maybe('SELECT body, fetched_at, expires_at FROM food_geo_cache WHERE key = $1', [key]);
    if (!row || (!stale && row.expires_at <= s.iso())) return null;
    return { body: parse(row.body), fetched_at: row.fetched_at, expires_at: row.expires_at, stale: row.expires_at <= s.iso() };
}
async function cachePut(s, key, body, ttlMs) {
    const fetchedAt = s.iso();
    const expiresAt = new Date(s.now() + ttlMs).toISOString();
    await s.db.query(
        `INSERT INTO food_geo_cache (key, body, fetched_at, expires_at) VALUES ($1, $2::jsonb, $3, $4)
         ON CONFLICT (key) DO UPDATE SET body = EXCLUDED.body, fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at`,
        [key, JSON.stringify(body), fetchedAt, expiresAt]);
    return { fetched_at: fetchedAt, expires_at: expiresAt };
}
/** Drop expired rows (called at boot; the table stays small because every answer is bounded). */
const cachePrune = (s) => s.db.exec('DELETE FROM food_geo_cache WHERE expires_at <= $1', [new Date(s.now() - STALE_KEEP_MS).toISOString()]);

/**
 * Prune the geo cache now, then hourly: a row 30 days past its TTL goes (until then it only stands in when OSM is down;
 * an expired row is otherwise ignored), which keeps the table small. The
 * interval is unref'd so it never holds the process open; the returned timer is what the entry point clears on
 * shutdown (server/index.js). This repository has no restore-drill mode; if one is added it must skip this timer,
 * because a drill reads a restored database and must not write to it.
 */
function startCachePrune(s, { intervalMs = 60 * 60 * 1000, log = console } = {}) {
    const tick = () => Promise.resolve(cachePrune(s)).catch((err) => log.warn('[OpenVibe.Food] geo cache prune:', err && err.message));
    tick();
    const timer = setInterval(tick, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
    return timer;
}

// ── food_plans ───────────────────────────────────────────────
async function insertPlan(s, p) {
    await s.db.query(
        'INSERT INTO food_plans (id, owner, title, people, days, budget, plan, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)',
        [p.id, p.owner, p.title || null, p.people, p.days, p.budget, JSON.stringify(p.plan), p.created_at]);
    return planRow(s, p.owner, p.id);
}
const planRow = (s, owner, id) => s.db.maybe('SELECT * FROM food_plans WHERE owner = $1 AND id = $2', [owner, id]);
async function listPlans(s, owner, { limit = 20 } = {}) {
    return s.db.many('SELECT * FROM food_plans WHERE owner = $1 ORDER BY id DESC LIMIT $2', [owner, Math.min(limit, PLAN_LIST_LIMIT)]);
}
const deletePlan = (s, owner, id) => s.db.exec('DELETE FROM food_plans WHERE owner = $1 AND id = $2', [owner, id]);

// ── Plan together: households (migrations/0005_plan_households.sql) ──
const MEMBERS_MAX = 12;          // people in one household besides its owner
const SHARED_PLANS_MAX = 50;     // households one person may belong to

/**
 * The plan and the viewer's place in it, or null when it is neither theirs nor shared with them. `role` is 'owner',
 * 'member' (a household member or a Specific-people editor: they tick the shopping list) or 'viewer' (shared with
 * them, read only). The share row decides when there is one; a plan that predates the backfill falls back to the
 * household link's own rule. Legacy food_plan_members members keep editing (their join link still means Can edit).
 * `joined` says this person has a join-link membership (a food_plan_members row): only that one they can leave
 * themselves; a Share-sheet grant is the owner's to take back.
 */
async function planForViewer(s, viewer, id, { sharing = null } = {}) {
    const row = await s.db.maybe('SELECT * FROM food_plans WHERE id = $1', [id]);
    if (!row) return null;
    if (row.owner === viewer) return { row, role: 'owner', canEdit: true, audience: sharing ? await sharing.audienceOf(id).catch(() => null) : (row.share_hash ? 'link' : 'private') };
    const memberRow = await s.db.maybe('SELECT 1 AS ok FROM food_plan_members WHERE plan_id = $1 AND member = $2', [id, viewer]);
    if (sharing) {
        const audience = await sharing.audienceOf(id).catch(() => null);
        if (audience) {
            const [view, edit] = await Promise.all([
                sharing.canView(viewer, id).catch(() => false),
                sharing.canEdit(viewer, id).catch(() => false),
            ]);
            if (view || edit || memberRow) return { row, role: edit || memberRow ? 'member' : 'viewer', canEdit: Boolean(edit || memberRow), joined: Boolean(memberRow), audience };
            return null;
        }
    }
    return memberRow ? { row, role: 'member', canEdit: true, joined: true, audience: row.share_hash ? 'link' : 'private' } : null;
}
const setChatRoom = (s, owner, id, slug) => s.db.exec('UPDATE food_plans SET chat_room = $3 WHERE owner = $1 AND id = $2', [owner, id, slug]);
const setShareHash = (s, owner, id, hash) => s.db.exec('UPDATE food_plans SET share_hash = $3 WHERE owner = $1 AND id = $2', [owner, id, hash]);
const planByShareHash = (s, hash) => s.db.maybe('SELECT * FROM food_plans WHERE share_hash = $1', [hash]);
const listMembers = (s, planId) => s.db.many('SELECT member, name, joined_at FROM food_plan_members WHERE plan_id = $1 ORDER BY joined_at', [planId]);
const listSharedPlans = (s, member) => s.db.many(
    'SELECT p.*, m.joined_at FROM food_plan_members m JOIN food_plans p ON p.id = m.plan_id WHERE m.member = $1 ORDER BY m.joined_at DESC LIMIT $2',
    [member, SHARED_PLANS_MAX]);

/** Join a household: 'joined', 'already', or a refusal code (food.plan.full, food.plan.too_many). */
async function addMember(s, planId, member, name, at) {
    return s.tx(async () => {
        if (await s.db.maybe('SELECT 1 AS ok FROM food_plan_members WHERE plan_id = $1 AND member = $2', [planId, member])) return 'already';
        const n = await s.db.maybe('SELECT COUNT(*)::int AS n FROM food_plan_members WHERE plan_id = $1', [planId]);
        if (Number(n.n) >= MEMBERS_MAX) return 'food.plan.full';
        const mine = await s.db.maybe('SELECT COUNT(*)::int AS n FROM food_plan_members WHERE member = $1', [member]);
        if (Number(mine.n) >= SHARED_PLANS_MAX) return 'food.plan.too_many';
        await s.db.exec('INSERT INTO food_plan_members (plan_id, member, name, joined_at) VALUES ($1, $2, $3, $4)', [planId, member, name || null, at]);
        // A new membership starts without a cupboard yes, even if a removal raced an old one.
        await s.db.exec('DELETE FROM food_household_cupboard_consent WHERE plan_id = $1 AND subject = $2', [planId, member]);
        // Back in the household: they are no longer to be taken out of its room (the owner's next sync adds them).
        await s.db.exec('DELETE FROM food_household_chat_leaves WHERE plan_id = $1 AND member = $2', [planId, member]);
        return 'joined';
    });
}
/**
 * Leave or be removed from a household: the membership and this person's cupboard consent for it go together. When the
 * household has a room on Chat (read here, in the same transaction), a row says this person is still to be taken out
 * of it (migrations/0017), so a Chat that cannot answer now is asked again later. Returns the room's slug when they
 * are to be taken out of one, else null (they were not a member, they own the plan, or there is no room).
 */
const removeMember = (s, planId, member, at = s.iso()) => s.tx(async () => {
    const was = await s.db.maybe('DELETE FROM food_plan_members WHERE plan_id = $1 AND member = $2 RETURNING member', [planId, member]);
    await s.db.exec('DELETE FROM food_household_cupboard_consent WHERE plan_id = $1 AND subject = $2', [planId, member]);
    if (!was) return null;
    const plan = await s.db.maybe('SELECT owner, chat_room FROM food_plans WHERE id = $1', [planId]);
    if (!plan || !plan.chat_room || plan.owner === member) return null;
    await s.db.exec(`INSERT INTO food_household_chat_leaves (plan_id, member, since) VALUES ($1, $2, $3)
        ON CONFLICT (plan_id, member) DO UPDATE SET since = EXCLUDED.since`, [planId, member, at]);
    return plan.chat_room;
});

// ── food_household_cupboard_consent ─────────────────────────
/** The people of this household who chose to let its AI member read their own cupboard. No row is no. */
const cupboardConsents = async (s, planId) => new Set((await s.db.many('SELECT subject FROM food_household_cupboard_consent WHERE plan_id = $1', [planId])).map((r) => r.subject));
/**
 * The own cupboards of the people who said yes for this household, subject → food slugs (empty when they list
 * nothing). One statement reads the yes and the cupboard together, so a no saved before it is never read past.
 */
async function sharedCupboards(s, planId) {
    const rows = await s.db.many(
        `SELECT c.subject, p.item FROM food_household_cupboard_consent c LEFT JOIN food_pantry p ON p.owner = c.subject
         WHERE c.plan_id = $1 ORDER BY c.subject, p.item`, [planId]);
    const out = new Map();
    for (const r of rows) {
        if (!out.has(r.subject)) out.set(r.subject, []);
        if (r.item != null) out.get(r.subject).push(r.item);
    }
    return out;
}
/**
 * Say yes or no for one person and one household. A yes is written only while the person is this plan's owner or a
 * member, checked in the same statement as the write, so a removal or a hand-over in between cannot leave a yes
 * behind; a no always goes through. Returns whether the person shares their cupboard now.
 */
async function setCupboardConsent(s, planId, subject, share, at = s.iso()) {
    if (!share) {
        await s.db.exec('DELETE FROM food_household_cupboard_consent WHERE plan_id = $1 AND subject = $2', [planId, subject]);
        return false;
    }
    await s.db.exec(
        `INSERT INTO food_household_cupboard_consent (plan_id, subject, granted_at)
         SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM food_plans WHERE id = $1 AND owner = $2)
                              OR EXISTS (SELECT 1 FROM food_plan_members WHERE plan_id = $1 AND member = $2)
         ON CONFLICT (plan_id, subject) DO NOTHING`,
        [planId, subject, at]);
    return Boolean(await s.db.maybe('SELECT 1 AS ok FROM food_household_cupboard_consent WHERE plan_id = $1 AND subject = $2', [planId, subject]));
}

const HOUSEHOLD_PANTRY_MAX = 200;
const HOUSEHOLD_PREFERENCES_MAX = 1000;
const householdPantryRows = (s, planId) => s.db.many('SELECT item, added_by, added_at FROM food_household_pantry WHERE plan_id = $1 ORDER BY item', [planId]);
const revisionOf = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0, 24);
/** The shared pantry items and the revision of that same row set, from one read so a rendered form can never
 *  pair an older list with a newer revision. */
async function householdPantryState(s, planId) {
    const rows = await householdPantryRows(s, planId);
    return {
        items: rows.map((r) => r.item),
        revision: revisionOf(rows.map((r) => [r.item, r.added_by, r.added_at])),
    };
}
/** The revision of the shared pantry (item, who added it, when) a rendered form was built from. */
async function householdPantryRevision(s, planId) {
    return (await householdPantryState(s, planId)).revision;
}
const getHouseholdPantry = async (s, planId) => (await householdPantryState(s, planId)).items;
/**
 * Replace the household's shared pantry with exactly this list; items kept keep who added them and when.
 * An optional expectedRevision refuses a stale form, and `merge` preserves concurrent disjoint additions
 * when a client submitted a pantry-only edit without a revision.
 */
async function setHouseholdPantry(s, planId, by, items, at = s.iso(), { expectedRevision = null, merge = false } = {}) {
    const sent = [...new Set(items)].slice(0, HOUSEHOLD_PANTRY_MAX);
    let result = sent.slice().sort();
    await s.tx(async () => {
        await s.db.query('SELECT id FROM food_plans WHERE id = $1 FOR UPDATE', [planId]);
        const existing = await householdPantryRows(s, planId);
        const existingItems = existing.map((r) => r.item).sort();
        const wanted = merge ? [...new Set([...existingItems, ...sent])].slice(0, HOUSEHOLD_PANTRY_MAX) : sent;
        const wantedSorted = wanted.slice().sort();
        const same = existingItems.length === wantedSorted.length && wantedSorted.every((item, i) => item === existingItems[i]);
        if (same) { result = wantedSorted; return; }
        if (expectedRevision) {
            const current = revisionOf(existing.map((r) => [r.item, r.added_by, r.added_at]));
            if (current !== expectedRevision) {
                const err = new Error('The shared pantry changed since this form was opened.');
                err.code = 'food.household.stale';
                throw err;
            }
        }
        const kept = new Map(existing.map((r) => [r.item, r]));
        await s.db.query('DELETE FROM food_household_pantry WHERE plan_id = $1', [planId]);
        for (const item of wantedSorted) {
            const old = kept.get(item);
            await s.db.query(
                'INSERT INTO food_household_pantry (plan_id, item, added_by, added_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
                [planId, item, old ? old.added_by : by, old ? old.added_at : at]);
        }
        result = wantedSorted;
    });
    return result;
}
const householdPreferencesRow = (s, planId) => s.db.maybe('SELECT preferences, updated_by, updated_at FROM food_household_preferences WHERE plan_id = $1', [planId]);
/** The shared preferences note and the revision of that same row, from one read so a rendered form can never
 *  pair an older note with a newer revision. */
async function householdPreferencesState(s, planId) {
    const row = await householdPreferencesRow(s, planId);
    return {
        preferences: row ? String(row.preferences || '') : '',
        revision: revisionOf(row ? [String(row.preferences || ''), row.updated_by || null, row.updated_at || null] : null),
    };
}
const householdPreferencesRevision = async (s, planId) => (await householdPreferencesState(s, planId)).revision;
const getHouseholdPreferences = async (s, planId) => (await householdPreferencesState(s, planId)).preferences;
/** Save the household's shared preferences note, owned by the person who last changed it. */
async function setHouseholdPreferences(s, planId, by, preferences, at = s.iso(), { expectedRevision = null } = {}) {
    const text = String(preferences == null ? '' : preferences).replace(/\r\n?/g, '\n').trim().slice(0, HOUSEHOLD_PREFERENCES_MAX);
    await s.tx(async () => {
        await s.db.query('SELECT id FROM food_plans WHERE id = $1 FOR UPDATE', [planId]);
        const existing = await householdPreferencesRow(s, planId);
        // An identical save is a no-op: the first editor and time stay, even when two tabs submit together.
        if (existing && String(existing.preferences || '') === text) return;
        if (!existing && !text) return;
        if (expectedRevision) {
            const current = revisionOf(existing ? [String(existing.preferences || ''), existing.updated_by || null, existing.updated_at || null] : null);
            if (current !== expectedRevision) {
                const err = new Error('The household preferences changed since this form was opened.');
                err.code = 'food.household.stale';
                throw err;
            }
        }
        await s.db.query(
            `INSERT INTO food_household_preferences (plan_id, preferences, updated_by, updated_at) VALUES ($1, $2, $3, $4)
             ON CONFLICT (plan_id) DO UPDATE SET preferences = EXCLUDED.preferences, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
             WHERE food_household_preferences.preferences IS DISTINCT FROM EXCLUDED.preferences`,
            [planId, text, by, at]);
    });
    return text;
}

/**
 * Whether this viewer may use the household's private shared space right now. The owner always can; a
 * Specific-people editor can while their current share grant allows editing; a join-link household member can
 * while the plan is still the Specific-people household its link invited them into. A removed member, an old
 * join link, or an audience change away from Specific people (revocation) closes it even if a legacy membership
 * row still lets the person open/tick the plan itself.
 */
async function householdAccess(s, viewer, planId, { sharing = null } = {}) {
    if (!viewer) return false;
    const row = await s.db.maybe('SELECT owner FROM food_plans WHERE id = $1', [planId]);
    if (!row) return false;
    if (row.owner === viewer) return true;
    const memberRow = await s.db.maybe('SELECT 1 AS ok FROM food_plan_members WHERE plan_id = $1 AND member = $2', [planId, viewer]);
    if (!sharing) return Boolean(memberRow);
    const audience = await sharing.audienceOf(planId).catch(() => null);
    if (!audience) return false;
    if (await sharing.canEdit(viewer, planId).catch(() => false)) return true;
    return audience === 'people' && Boolean(memberRow);
}

const listTicks = (s, planId) => s.db.many('SELECT item, ticked_by, name, ticked_at FROM food_plan_ticks WHERE plan_id = $1', [planId]);
const tick = (s, planId, item, by, name, at) => s.db.exec(
    `INSERT INTO food_plan_ticks (plan_id, item, ticked_by, name, ticked_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (plan_id, item) DO UPDATE SET ticked_by = EXCLUDED.ticked_by, name = EXCLUDED.name, ticked_at = EXCLUDED.ticked_at`,
    [planId, item, by, name || null, at]);
const untick = (s, planId, item) => s.db.exec('DELETE FROM food_plan_ticks WHERE plan_id = $1 AND item = $2', [planId, item]);

const planToWire = (row) => ({
    id: row.id, title: row.title || null, people: Number(row.people), days: Number(row.days),
    budget: row.budget == null ? null : Number(row.budget), created_at: row.created_at, plan: parse(row.plan),
});

// ── food_pantry ──────────────────────────────────────────────
const getPantry = async (s, owner) => (await s.db.many('SELECT item, added_at FROM food_pantry WHERE owner = $1 ORDER BY item', [owner])).map((r) => r.item);
const pantryRows = (s, owner) => s.db.many('SELECT item, added_at FROM food_pantry WHERE owner = $1 ORDER BY item', [owner]);
/** Add one item to a person's pantry (pantry by barcode); already there is fine. */
const addPantryItem = (s, owner, item) => s.db.query('INSERT INTO food_pantry (owner, item, added_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [owner, item, s.iso()]);
/** Replace a person's pantry with exactly this list, in one transaction (what PUT means). */
async function setPantry(s, owner, items) {
    const addedAt = s.iso();
    await s.tx(async () => {
        await s.db.query('DELETE FROM food_pantry WHERE owner = $1', [owner]);
        for (const item of items) await s.db.query('INSERT INTO food_pantry (owner, item, added_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [owner, item, addedAt]);
    });
    return items.slice().sort();
}

// ── food_recipe_suggestions ─────────────────────────────────
async function insertRecipeSuggestion(s, r) {
    await s.db.query(
        'INSERT INTO food_recipe_suggestions (id, subject_id, created_at, ask, people, ai_run_id, recipes) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)',
        [r.id, r.subject_id, r.created_at, r.ask || null, r.people == null ? null : r.people, r.ai_run_id || null, JSON.stringify(r.recipes)]);
    // Food keeps the last 20 suggestions per person; the oldest drop out.
    await s.db.exec(
        'DELETE FROM food_recipe_suggestions WHERE subject_id = $1 AND id NOT IN (SELECT id FROM food_recipe_suggestions WHERE subject_id = $1 ORDER BY id DESC LIMIT $2)',
        [r.subject_id, RECIPE_SUGGESTION_LIST_LIMIT]);
    return recipeSuggestionRow(s, r.subject_id, r.id);
}
const recipeSuggestionRow = (s, subjectId, id) => s.db.maybe('SELECT * FROM food_recipe_suggestions WHERE subject_id = $1 AND id = $2', [subjectId, id]);
async function listRecipeSuggestions(s, subjectId, { limit = 20 } = {}) {
    return s.db.many('SELECT * FROM food_recipe_suggestions WHERE subject_id = $1 ORDER BY id DESC LIMIT $2', [subjectId, Math.min(limit, RECIPE_SUGGESTION_LIST_LIMIT)]);
}
/** The number of suggestions a person made on or after `since` (an ISO date, for the daily cap). */
const countRecipeSuggestionsSince = (s, subjectId, since) => s.db.value('SELECT count(*)::int FROM food_recipe_suggestions WHERE subject_id = $1 AND created_at >= $2', [subjectId, since]);

const recipeSuggestionToWire = (row) => ({
    id: row.id, created_at: row.created_at, ask: row.ask || null,
    people: row.people == null ? null : Number(row.people), ai_run_id: row.ai_run_id || null,
    recipes: parse(row.recipes),
});

module.exports = {
    cacheGet, cachePut, cachePrune, startCachePrune,
    insertPlan, planRow, listPlans, deletePlan, planToWire,
    planForViewer, setChatRoom, setShareHash, planByShareHash, listMembers, listSharedPlans, addMember, removeMember, listTicks, tick, untick,
    cupboardConsents, sharedCupboards, setCupboardConsent,
    MEMBERS_MAX, SHARED_PLANS_MAX, HOUSEHOLD_PANTRY_MAX, HOUSEHOLD_PREFERENCES_MAX,
    getHouseholdPantry, setHouseholdPantry, householdPantryRevision, householdPantryState,
    getHouseholdPreferences, setHouseholdPreferences, householdPreferencesRevision, householdPreferencesState, householdAccess,
    getPantry, pantryRows, setPantry, addPantryItem,
    insertRecipeSuggestion, recipeSuggestionRow, listRecipeSuggestions, countRecipeSuggestionsSince, recipeSuggestionToWire,
};
