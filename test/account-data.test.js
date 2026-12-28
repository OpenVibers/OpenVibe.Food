'use strict';
/**
 * ADR-033: Food's part of an account export (plans and pantry) and of an account deletion, applied through the
 * service's own /internal/events route with a stand-in Network. Real rows are made through the service's store, the
 * signed delivery is answered by openvibe-sdk/account-data, and the part only ever carries person A's rows. A
 * redelivery erases nothing twice, and the route refuses a bad signature and a forwarded request.
 */
const assert = require('assert');
const http = require('http');
const { boot, check, done } = require('./helpers/boot');
const { createNetworkSender, uncovered } = require('openvibe-sdk/account-data');
const { signDeliveryHeaders } = require('openvibe-sdk/events');
const foodStore = require('../server/food/store');
const { TABLES } = require('../server/identity/account-data');
const { testDb } = require('./helpers/db');

const A = 'usr_01JZ0000000000000000000AAA';
const B = 'usr_01JZ0000000000000000000BBB';
const OLD = 'usr_01JZ0000000000000000000MRG';
const C = 'usr_01JZ0000000000000000000CCC';
const EXP = 'exp_01JZ0000000000000000000EXP';
const DEL = 'del_01JZ0000000000000000000DEX';
// Fixture secrets, built so they never look like a real key to a scanner.
const SECRET = `whsec_${'fixture'.repeat(6)}`;
const WRONG = `whsec_${'mismatch'.repeat(5)}`;

const exportEvent = { event_id: 'evt_01JZ0000000000000000000E01', event_type: 'network.account.export_requested', source: 'network', payload: { export_id: EXP, subject: A } };
const deleteEvent = { event_id: 'evt_01JZ0000000000000000000D01', event_type: 'network.account.deleted', source: 'network', payload: { deletion_id: DEL, subject: A, aliases: [OLD] } };
const bodyOf = (ev) => JSON.stringify({ event: ev, seq: 1 });

/** A stand-in for Network's internal routes: the token endpoint, the export part and the deletion confirmation. */
async function startNetworkStub({ partStatus = 201, confirmStatus = 201 } = {}) {
    const calls = [];
    const statusOf = (v) => (typeof v === 'function' ? v() : v);
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            const raw = Buffer.concat(chunks);
            const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
            if (req.url === '/oauth/token') return json(200, { access_token: 'tok_food', token_type: 'Bearer', expires_in: 300, scope: 'openvibe.network' });
            calls.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(raw.toString() || 'null') });
            return json(req.url.includes('/parts') ? statusOf(partStatus) : statusOf(confirmStatus), {});
        });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => server.close(r)) };
}

/** Make a plan and a pantry for one person, through the store the API writes with (server/food/store.js). */
async function makeRows(t, subject, title) {
    const s = t.ctx.s;
    await foodStore.insertPlan(s, { id: s.newId('pln'), owner: `user:${subject}`, title, people: 2, days: 3, budget: null, plan: { days: [{ items: [title] }] }, created_at: s.iso() });
    await foodStore.setPantry(s, `user:${subject}`, [title]);
    await foodStore.insertRecipeSuggestion(s, { id: s.newId('rcp'), subject_id: `user:${subject}`, created_at: s.iso(), ask: `ask-${title}`, people: 2, ai_run_id: 'run_1', recipes: [{ title }] });
}

/** Plan together: A joins B's household, shares its space, and ticks an item off B's shopping list. */
async function joinB(t) {
    const s = t.ctx.s;
    const bPlan = (await s.db.maybe('SELECT id FROM food_plans WHERE owner = $1', [`user:${B}`])).id;
    await foodStore.addMember(s, bPlan, `user:${A}`, 'Person A', s.iso());
    await foodStore.tick(s, bPlan, 'oats', `user:${A}`, 'Person A', s.iso());
    await foodStore.setHouseholdPantry(s, bPlan, `user:${A}`, ['canned-beans']);
    await foodStore.setHouseholdPreferences(s, bPlan, `user:${A}`, 'No peanuts; cheap dinners.');
    await foodStore.setCupboardConsent(s, bPlan, `user:${A}`, true);
    // A also left C's household, which has a room on Chat, before Chat took them out of it (migrations/0017).
    const cPlan = s.newId('pln');
    await foodStore.insertPlan(s, { id: cPlan, owner: `user:${C}`, title: 'person-c', people: 2, days: 3, budget: null, plan: { days: [] }, created_at: s.iso() });
    await foodStore.setChatRoom(s, `user:${C}`, cPlan, 'household-c');
    await foodStore.addMember(s, cPlan, `user:${A}`, 'Person A', s.iso());
    assert.strictEqual(await foodStore.removeMember(s, cPlan, `user:${A}`), 'household-c');
    return bPlan;
}

(async () => {
    await check('every table that names a person is covered or exempted with a reason', async () => {
        const d = await testDb();
        try {
            const missing = await uncovered(d.db, {
                tables: TABLES,
                exempt: {
                    account_data_events: 'the ledger of requests itself: which export and deletion Food applied',
                    share_members: 'the people a plan is shared with: erased and exported through the plan it belongs to',
                    share_access_requests: 'an ask for access to a plan: erased with the plan or with the person asking',
                    food_share_defaults: 'the person\'s default audience for new plans: erased with the person',
                },
            });
            assert.deepStrictEqual(missing, [], `a table with a person column is neither covered nor exempted: ${missing.join(', ')}`);
        } finally { await d.close(); }
    });

    await check('an export part carries only the person\'s plans and pantry, and no secret', async () => {
        const stub = await startNetworkStub();
        const sender = createNetworkSender({ networkInternalUrl: stub.url, clientId: 'food', clientSecret: 'food-secret' });
        const t = await boot({ env: { FOOD_EVENTS_SECRET: SECRET }, accountSend: sender });
        try {
            await makeRows(t, A, 'person-a');
            await makeRows(t, B, 'person-b');
            const bPlan = await joinB(t);

            const res = await t.get('/internal/events', { method: 'POST', body: bodyOf(exportEvent), headers: { 'Content-Type': 'application/json', ...signDeliveryHeaders(bodyOf(exportEvent), SECRET) } });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.json().outcome, 'exported');

            const part = stub.calls.find((c) => c.url === `/internal/account-exports/${EXP}/parts`);
            assert.ok(part, 'the part was pushed to Network');
            assert.strictEqual(part.auth, 'Bearer tok_food', 'with this service\'s own token');
            assert.strictEqual(part.body.subject, A);
            assert.deepStrictEqual(part.body.files.map((f) => f.name).sort(), ['household-chat-leaves.json', 'household-cupboard-consent.json', 'household-pantry.json', 'household-preferences.json', 'households.json', 'pantry.json', 'plans.json', 'recipe-suggestions.json', 'shopping-ticks.json']);
            assert.deepStrictEqual(part.body.files.find((f) => f.name === 'households.json').content.map((m) => m.plan_id), [bPlan], 'the household A joined');
            assert.deepStrictEqual(part.body.files.find((f) => f.name === 'shopping-ticks.json').content.map((x) => x.item), ['oats'], 'what A ticked');
            assert.deepStrictEqual(part.body.files.find((f) => f.name === 'household-pantry.json').content.map((x) => x.item), ['canned-beans'], 'the shared pantry item A added');
            assert.deepStrictEqual(part.body.files.find((f) => f.name === 'household-preferences.json').content.map((x) => x.preferences), ['No peanuts; cheap dinners.'], 'the preferences A edited');
            assert.deepStrictEqual(part.body.files.find((f) => f.name === 'household-cupboard-consent.json').content.map((x) => x.plan_id), [bPlan], 'the household A let read their cupboard');
            assert.deepStrictEqual(part.body.files.find((f) => f.name === 'household-chat-leaves.json').content.map((x) => x.member), [`user:${A}`], 'the room A is still to be taken out of');
            const plans = part.body.files.find((f) => f.name === 'plans.json').content;
            assert.strictEqual(plans.length, 1);
            assert.strictEqual(plans[0].title, 'person-a');
            const suggestions = part.body.files.find((f) => f.name === 'recipe-suggestions.json').content;
            assert.strictEqual(suggestions.length, 1);
            assert.strictEqual(suggestions[0].ask, 'ask-person-a');
            assert.ok(!JSON.stringify(part.body).includes('person-b'), 'nobody else\'s rows');
            assert.ok(!/token|secret|password/i.test(JSON.stringify(part.body)), 'no secret is exported');
        } finally { await t.close(); await stub.close(); }
    });

    await check('a deletion erases the person and their aliases once, keeps someone else, and confirms with counts', async () => {
        const stub = await startNetworkStub();
        const sender = createNetworkSender({ networkInternalUrl: stub.url, clientId: 'food', clientSecret: 'food-secret' });
        const t = await boot({ env: { FOOD_EVENTS_SECRET: SECRET }, accountSend: sender });
        try {
            await makeRows(t, A, 'person-a');
            await makeRows(t, B, 'person-b');
            const bPlan = await joinB(t);
            const gone = async (subject) => await t.ctx.s.db.value('SELECT count(*)::int FROM food_plans WHERE owner = $1', [`user:${subject}`]);

            const res = await t.get('/internal/events', { method: 'POST', body: bodyOf(deleteEvent), headers: { 'Content-Type': 'application/json', ...signDeliveryHeaders(bodyOf(deleteEvent), SECRET) } });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.json().outcome, 'erased');
            assert.strictEqual(await gone(A), 0, 'the person\'s plans are gone');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_pantry WHERE owner = $1', [`user:${A}`]), 0, 'the pantry is gone');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_recipe_suggestions WHERE subject_id = $1', [`user:${A}`]), 0, 'the recipe suggestions are gone');
            assert.strictEqual(await gone(B), 1, 'someone else\'s plan stays');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_plan_members WHERE plan_id = $1', [bPlan]), 0, 'A left B\'s household');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_plan_ticks WHERE plan_id = $1', [bPlan]), 0, 'A\'s tick on B\'s list is gone');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_pantry WHERE plan_id = $1', [bPlan]), 0, 'the shared pantry item A added is gone');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_preferences WHERE plan_id = $1', [bPlan]), 0, 'the preferences A last edited are gone');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_cupboard_consent WHERE plan_id = $1', [bPlan]), 0, 'A\'s cupboard yes is gone');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_chat_leaves WHERE member = $1', [`user:${A}`]), 0, 'the room A left is no longer noted');

            const confirmation = stub.calls.find((c) => c.url === `/internal/account-deletions/${DEL}/confirmations`);
            assert.ok(confirmation, 'the confirmation was sent');
            assert.deepStrictEqual(confirmation.body.erased, { food_plans: 1, food_pantry: 1, food_recipe_suggestions: 1, food_plan_members: 1, food_plan_ticks: 1, food_household_pantry: 1, food_household_preferences: 1, food_household_cupboard_consent: 1, food_household_chat_leaves: 1 });
            assert.deepStrictEqual(confirmation.body.retained, {});
            assert.ok(!Number.isNaN(Date.parse(confirmation.body.completed_at)));

            // A redelivery must not erase again: rows written after the deletion stay.
            await makeRows(t, A, 'written-later');
            const again = await t.get('/internal/events', { method: 'POST', body: bodyOf(deleteEvent), headers: { 'Content-Type': 'application/json', ...signDeliveryHeaders(bodyOf(deleteEvent), SECRET) } });
            assert.strictEqual(again.status, 200);
            assert.strictEqual(again.json().outcome, 'unchanged');
            assert.strictEqual(await gone(A), 1, 'nothing was erased twice');
        } finally { await t.close(); await stub.close(); }
    });

    await check('the internal route refuses a bad signature (401) and a forwarded request (403)', async () => {
        const stub = await startNetworkStub();
        const sender = createNetworkSender({ networkInternalUrl: stub.url, clientId: 'food', clientSecret: 'food-secret' });
        const t = await boot({ env: { FOOD_EVENTS_SECRET: SECRET }, accountSend: sender });
        try {
            const bad = await t.get('/internal/events', { method: 'POST', body: bodyOf(exportEvent), headers: { 'Content-Type': 'application/json', ...signDeliveryHeaders(bodyOf(exportEvent), WRONG) } });
            assert.strictEqual(bad.status, 401);

            const forwarded = await t.get('/internal/events', { method: 'POST', body: bodyOf(exportEvent), headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9', ...signDeliveryHeaders(bodyOf(exportEvent), SECRET) } });
            assert.strictEqual(forwarded.status, 403);
        } finally { await t.close(); await stub.close(); }
    });

    done();
})();
