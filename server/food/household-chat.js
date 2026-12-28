'use strict';

/**
 * A household's chat (the owner's Q15: a household with a shared pantry and a group chat with an AI member that knows
 * it). A household is a saved plan shared with its members (migrations/0005). Its owner can open a private room on
 * OpenVibe.Chat for it: Food calls Chat's room API as the owner (their own Network token from this site's session),
 * makes the room, adds every member by account subject, and adds an AI member, Pantry, linked to this plan. When
 * someone writes @pantry there, Chat reads contextOf() through GET /internal/households/:planId/chat-context with its
 * service token (food.household.read) and the AI answers knowing the plan, what is still to buy, the shared household
 * pantry, and the own cupboard of each person who chose to share it with this household (off until they say yes).
 *
 *   contextOf(s, planId)                          → { text, source, updated_at } | null
 *   openRoom(deps, s, row, members)               → { ok, slug } | { ok: false, detail }
 *   syncMembers(deps, s, row, members)            takes out anyone who left while Chat could not answer, then adds
 *                                                 members who joined since (the owner's page view, at most every ten
 *                                                 minutes a plan)
 *   removeMember(deps, s, row, member, { self })  ends a membership: the household's rows, then the room (the owner
 *                                                 removes them, or they leave, each with their own token); a room
 *                                                 Chat did not confirm is retried by the owner's next sync
 *
 * deps: { config, token, fetchImpl, log }. Food stores only the room's slug (food_plans.chat_room).
 */
const foods = require('./foods');
const store = require('./store');

const AI_NAME = 'Pantry';
const PERSONA = 'A friendly, practical cook for this household. Suggest cheap, simple meals from what is already in our cupboards and on our plan, say what we would still need to buy, and keep answers short.';
const SOURCE = 'OpenVibe.Food household';
const synced = new Map();   // plan id → last member sync (ms)

const nameOfFood = (slug) => { const f = foods.getFood(slug); return f ? f.name : slug; };
const list = (items, empty = 'nothing') => (items.length ? items.join(', ') : empty);

/** The household as text for the AI member: who, the plan, what is left to buy, and the cupboards shared with it. */
async function contextOf(s, planId) {
    const row = await s.db.maybe('SELECT * FROM food_plans WHERE id = $1', [planId]);
    if (!row) return null;
    const plan = typeof row.plan === 'string' ? JSON.parse(row.plan) : row.plan;
    const [members, ticks, sharedPantry, sharedPreferences] = await Promise.all([
        store.listMembers(s, row.id), store.listTicks(s, row.id),
        store.getHouseholdPantry(s, row.id), store.getHouseholdPreferences(s, row.id),
    ]);
    const ticked = new Set(ticks.map((t) => t.item));
    const people = [{ who: row.owner, name: 'the plan\'s owner' }, ...members.map((m) => ({ who: m.member, name: m.name || 'a member' }))];
    const lines = [];
    lines.push(`Household: ${people.map((p) => p.name).join(', ')} (${people.length} ${people.length === 1 ? 'person' : 'people'}).`);
    lines.push(`Plan "${row.title || 'Meal plan'}": ${plan.spec.people} ${plan.spec.people === 1 ? 'person' : 'people'}, ${plan.spec.days} ${plan.spec.days === 1 ? 'day' : 'days'}${plan.spec.budget != null ? `, budget ${plan.spec.budget} USD` : ''}, estimated ${plan.totals.cost} USD.`);
    const toBuy = plan.shopping_list.filter((i) => !ticked.has(i.slug)).map((i) => `${i.name} ×${i.packs}`);
    const got = plan.shopping_list.filter((i) => ticked.has(i.slug)).map((i) => i.name);
    lines.push(`Still to buy: ${list(toBuy)}.`);
    if (got.length) lines.push(`Already bought: ${list(got)}.`);
    lines.push(`Shared household pantry: ${list(sharedPantry.map(nameOfFood), 'nothing yet')}.`);
    if (sharedPreferences.trim()) lines.push(`Household preferences: ${sharedPreferences.trim()}`);
    const menu = (plan.menu || []).slice(0, 7).map((d) => `Day ${d.day}: ${['breakfast', 'lunch', 'dinner', 'snack'].map((k) => `${k} ${list(d[k] || [], '-')}`).join('; ')}`);
    if (menu.length) lines.push(`The plan's meals:\n${menu.join('\n')}`);
    // A person's own cupboard is theirs: it is read only while they said yes for this household, the yes and the
    // cupboard in one statement, last, so a no saved before that read keeps it out of this answer too. Without a
    // yes, nothing of it is read or sent.
    const cupboards = await store.sharedCupboards(s, row.id);
    for (const p of people) {
        const whose = p.name === 'the plan\'s owner' ? 'The owner\'s' : `${p.name}'s`;
        const items = cupboards.get(p.who);
        if (!items) { lines.push(`${whose} cupboard: not shared.`); continue; }
        lines.push(`${whose} cupboard: ${list(items.map(nameOfFood), 'empty (nothing listed on OpenVibe.Food)')}.`);
    }
    return { text: lines.join('\n').slice(0, 4000), source: SOURCE, updated_at: new Date(s.now()).toISOString() };
}

async function chatCall(deps, method, path, body) {
    const res = await (deps.fetchImpl || globalThis.fetch)(`${deps.config.chat.internalUrl}/api/chat/rooms${path}`, {
        method,
        headers: { Authorization: `Bearer ${deps.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, body: json };
}

const subjectOf = (requester) => String(requester || '').replace(/^user:/, '');

/** Make the household's room on Chat (private), add its members and Pantry. */
async function openRoom(deps, s, row, members) {
    if (!deps.token) return { ok: false, detail: 'Sign in again, then start the chat.' };
    const slug = `household-${row.id.slice(-10).toLowerCase()}`;
    const name = `${String(row.title || 'Our household').slice(0, 30)} household`.replace(/\s+/g, ' ').trim();
    let made = await chatCall(deps, 'POST', '/', { name, slug, topic: 'Our meal plan, our shopping and what to cook. Write @pantry to ask the AI.', visibility: 'private' });
    if (!made.ok && made.status !== 409) {
        (deps.log || console).warn(`[Food] household chat for ${row.id}: Chat answered ${made.status}`);
        return { ok: false, detail: made.status === 401 ? 'Sign in again, then start the chat.' : 'OpenVibe.Chat did not make the room just now. Try again in a minute.' };
    }
    if (!made.ok) {
        // 409: the address exists. It is this household's room only if this person owns it.
        const mine = await chatCall(deps, 'GET', `/${slug}`);
        if (!mine.ok || !mine.body || !mine.body.room || mine.body.room.role !== 'owner') return { ok: false, detail: 'A room with this household\'s address already exists on OpenVibe.Chat.' };
        made = mine;
    }
    // The room is the household's from here on, before anyone is added: someone who leaves while the members are
    // being added is then recorded to be taken out of it (store.removeMember reads the room in its transaction).
    await store.setChatRoom(s, row.owner, row.id, slug);
    synced.set(row.id, Date.now());
    await addMembers(deps, s, row.id, slug, members);
    const ai = await chatCall(deps, 'POST', `/${slug}/ai-members`, { name: AI_NAME, persona: PERSONA, link_service: 'food', link_resource: row.id });
    if (!ai.ok && ai.status !== 409) (deps.log || console).warn(`[Food] household chat ${slug}: adding ${AI_NAME} answered ${ai.status}`);
    return { ok: true, slug };
}

const isMember = async (s, planId, member) => Boolean(await s.db.maybe('SELECT 1 AS one FROM food_plan_members WHERE plan_id = $1 AND member = $2', [planId, member]));

/**
 * Add the household's members to its room. The list was read before the calls, so each person is checked again right
 * before their add (someone who left meanwhile is not added) and right after it (someone who left while the add was
 * on its way is taken out again): a removal never ends with the person in the room.
 */
async function addMembers(deps, s, planId, slug, members) {
    for (const m of members) {
        if (!await isMember(s, planId, m.member)) continue;
        const r = await chatCall(deps, 'POST', `/${slug}/members`, { subject: subjectOf(m.member), role: 'member' });
        if (!r.ok) { (deps.log || console).warn(`[Food] household chat ${slug}: a member could not be added (${r.status})`); continue; }
        if (!await isMember(s, planId, m.member)) await takeOut(deps, s, planId, slug, m.member);
    }
}

/**
 * Take one person out of the room: they leave themselves (self, their token) or the owner removes them (role none,
 * the owner's token). Out means Chat said so, or answered 404 (no such room or account, or not theirs to read: they
 * are not in it); then the row that says they are still to be taken out goes. Anything else keeps the row. → done
 */
async function takeOut(deps, s, planId, slug, member, { self = false } = {}) {
    const log = deps.log || console;
    let r;
    try {
        r = self
            ? await chatCall(deps, 'POST', `/${slug}/leave`)
            : await chatCall(deps, 'POST', `/${slug}/members`, { subject: subjectOf(member), role: 'none' });
    } catch (err) {
        log.warn(`[Food] household chat ${slug}: a member could not be taken out (${err && err.name})`);
        return false;
    }
    if (!r.ok && r.status !== 404) { log.warn(`[Food] household chat ${slug}: a member could not be taken out (${r.status})`); return false; }
    await s.db.exec('DELETE FROM food_household_chat_leaves WHERE plan_id = $1 AND member = $2', [planId, member]);
    return true;
}

/** The people still to be taken out of the room (left or removed while Chat could not confirm it), as the owner. */
async function takeOutLeft(deps, s, row) {
    const left = await s.db.many(
        `SELECT l.member FROM food_household_chat_leaves l WHERE l.plan_id = $1
           AND NOT EXISTS (SELECT 1 FROM food_plan_members m WHERE m.plan_id = l.plan_id AND m.member = l.member)
         ORDER BY l.since LIMIT 50`, [row.id]);
    for (const { member } of left) {
        if (member === row.owner || await isMember(s, row.id, member)) continue;
        await takeOut(deps, s, row.id, row.chat_room, member);
    }
}

/**
 * On the owner's page view (every ten minutes at most): take out anyone who left while Chat could not answer, then add
 * anyone who joined the household since the last sync.
 */
async function syncMembers(deps, s, row, members, { now = Date.now() } = {}) {
    if (!row.chat_room || !deps.token) return;
    const last = synced.get(row.id) || 0;
    if (now - last < 600_000) return;
    synced.set(row.id, now);
    if (synced.size > 2000) synced.delete(synced.keys().next().value);
    await takeOutLeft(deps, s, row);
    await addMembers(deps, s, row.id, row.chat_room, members);
}

/**
 * Someone stops being in the household: the owner removes them, or they leave (self). Their membership and their
 * cupboard yes end first, whatever Chat answers, and when the household has a room the same transaction records that
 * they are to be taken out of it; then they are, so the room keeps exactly the household's people. The owner takes
 * them out (role none); someone leaving leaves the room themselves, each with their own Network token. When Chat does
 * not confirm it (down, slow, no token), the owner's next page view takes them out (the sync is let run at once).
 * Only someone who was in the household leaves the room: anyone the owner added in Chat by hand stays.
 */
async function removeMember(deps, s, row, member, { self = false } = {}) {
    const slug = await store.removeMember(s, row.id, member);
    if (!slug) return;
    if (!deps.token) (deps.log || console).warn(`[Food] household chat ${slug}: no Network token to take a member out`);
    if (!deps.token || !await takeOut(deps, s, row.id, slug, member, { self })) synced.delete(row.id);
}

function _reset() { synced.clear(); }

module.exports = { AI_NAME, contextOf, openRoom, syncMembers, removeMember, _reset };
