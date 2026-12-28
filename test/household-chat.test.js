'use strict';
/**
 * A household's chat (server/food/household-chat.js): the owner of a shared plan opens a private room on OpenVibe.Chat
 * (a stand-in here) as themselves, with every member added by account subject and Pantry, an AI member linked to the
 * plan; only the owner can; the page links the room for everyone. Chat's AI member reads the household through
 * GET /internal/households/:id/chat-context with a service token carrying food.household.read: the plan, what is
 * still to buy and the cupboards their people chose to share. A person, or a service without the capability, is refused.
 * Somebody the owner removes, or who leaves, is taken out of the room too, and their membership ends even if Chat is down.
 */
const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const { serviceAuth } = require('openvibe-contracts');
const { boot, check, done } = require('./helpers/boot');
const householdChat = require('../server/food/household-chat');

const SAME = { 'sec-fetch-site': 'same-origin' };

/**
 * A stand-in for OpenVibe.Chat's room API: records every call, answers like Chat. `state.hold` (a promise) keeps every
 * add of a member waiting until it settles, and `state.held` is told when one arrives.
 */
function startChat() {
    const calls = [];
    const state = { down: false, hold: null, held: null };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', async () => {
            const json = body ? JSON.parse(body) : null;
            const call = { method: req.method, url: req.url, auth: req.headers.authorization || null, json };
            calls.push(call);
            const send = (status, obj) => { call.status = status; res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
            if (state.down) return send(503, { error: 'Down' });
            if (state.hold && json && json.role === 'member') { const hold = state.hold; if (state.held) state.held(); await hold; }
            if (req.method === 'POST' && /\/leave$/.test(req.url)) return send(200, { ok: true });
            if (req.method === 'POST' && req.url === '/api/chat/rooms/') return send(201, { room: { slug: json.slug, name: json.name, role: 'owner', visibility: json.visibility } });
            if (req.method === 'POST' && /\/members$/.test(req.url)) return send(200, { ok: true, role: 'member' });
            if (req.method === 'POST' && /\/ai-members$/.test(req.url)) return send(201, { id: 1, name: json.name, handle: 'pantry' });
            return send(404, { error: 'No such room' });
        });
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, calls, state, close: () => new Promise((r) => server.close(r)) })));
}

/** The account subject a call to Chat was made as (the payload of its Network token). */
const callerOf = (call) => JSON.parse(Buffer.from(String(call.auth).replace(/^Bearer /, '').split('.')[1], 'base64url').toString()).subject_id;

/** Where a person ends in the room after every call Chat answered: 'member', 'none' (taken out), 'left' or null. */
function roomRoleOf(calls, slug, who) {
    let role = null;
    for (const c of calls) {
        if (c.status !== 200) continue;
        if (c.url === `/api/chat/rooms/${slug}/members` && c.json && c.json.subject === who.subject) role = c.json.role;
        if (c.url === `/api/chat/rooms/${slug}/leave` && callerOf(c) === who.subject) role = 'left';
    }
    return role;
}

/** The owner's page view, with the member sync it starts awaited (through the module, no timers). */
async function ownerView(t, id, as) {
    const real = householdChat.syncMembers;
    let ran = null;
    householdChat.syncMembers = (...args) => { ran = real(...args); return ran; };
    try { assert.strictEqual((await t.get(`/plan/p/${id}`, { as })).status, 200); } finally { householdChat.syncMembers = real; }
    assert.ok(ran, 'the owner\'s page view synced the room');
    await ran;
}

function serviceToken(t, cap) {
    const now = Math.floor(Date.now() / 1000);
    return serviceAuth.signServiceToken({ iss: t.network.url, sub: 'svc:chat', actor_type: 'service', aud: ['openvibe.food'], cap, iat: now, exp: now + 300, jti: `tok_${crypto.randomUUID()}` }, t.network.privatePem);
}

(async () => {
    const chat = await startChat();
    const t = await boot({ env: { FOOD_CHAT_INTERNAL_URL: chat.url, FOOD_CHAT_PUBLIC_URL: 'https://openvibe.chat' } });
    const kim = t.network.addUser('kim');
    const lee = t.network.addUser('lee');
    const ana = t.network.addUser('ana');
    const bo = t.network.addUser('bo');
    let id = null;
    let secret = null;
    try {
        await check('the owner starts the household chat: a private room as themselves, the members, and Pantry', async () => {
            const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '2', days: '3', title: 'Our week' }, headers: SAME });
            id = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            const shared = await t.get(`/plan/p/${id}/share`, { as: kim, method: 'POST', form: {}, headers: SAME });
            secret = (/\/plan\/join\/([A-Za-z0-9_-]{43})/.exec(shared.text) || [])[1];
            assert.strictEqual((await t.get(`/plan/join/${secret}`, { as: lee, method: 'POST', form: {}, headers: SAME })).status, 303);
            await t.get('/api/v1/pantry', { json: { items: ['white-rice', 'canned-beans'] }, method: 'PUT', as: kim, headers: SAME });
            await t.get('/api/v1/pantry', { json: { items: ['onion-3lb'] }, method: 'PUT', as: lee, headers: SAME });

            const before = await t.get(`/plan/p/${id}`, { as: kim });
            assert.ok(before.text.includes('Start the household chat'));
            assert.strictEqual((await t.get(`/plan/p/${id}/chat`, { as: lee, method: 'POST', form: {}, headers: SAME })).status, 403, 'only the owner');
            const started = await t.get(`/plan/p/${id}/chat`, { as: kim, method: 'POST', form: {}, headers: SAME });
            assert.strictEqual(started.status, 303, started.text.slice(0, 200));
            const slug = `household-${id.slice(-10).toLowerCase()}`;
            const room = chat.calls.find((c) => c.method === 'POST' && c.url === '/api/chat/rooms/');
            assert.deepStrictEqual([room.json.slug, room.json.visibility, room.json.name], [slug, 'private', 'Our week household']);
            assert.match(room.auth, /^Bearer ey/, 'as the owner, with their own Network token');
            const member = chat.calls.find((c) => c.url === `/api/chat/rooms/${slug}/members`);
            assert.deepStrictEqual(member.json, { subject: lee.subject, role: 'member' }, 'members by account subject');
            const ai = chat.calls.find((c) => c.url === `/api/chat/rooms/${slug}/ai-members`);
            assert.deepStrictEqual([ai.json.name, ai.json.link_service, ai.json.link_resource], ['Pantry', 'food', id]);

            const page = await t.get(`/plan/p/${id}`, { as: lee });
            assert.ok(page.text.includes(`href="https://openvibe.chat/r/${slug}"`), 'every member gets the link');
            assert.ok(page.text.includes('@pantry'));
            const again = await t.get(`/plan/p/${id}/chat`, { as: kim, method: 'POST', form: {}, headers: SAME });
            assert.strictEqual(again.status, 303);
            assert.strictEqual(chat.calls.filter((c) => c.url === '/api/chat/rooms/').length, 1, 'one room per household');
        });

        await check('Chat reads the household with food.household.read: the plan, what is left to buy, the cupboards shared with it', async () => {
            for (const who of [kim, lee]) assert.strictEqual((await t.get(`/plan/p/${id}/cupboard`, { as: who, method: 'POST', form: { share: '1' }, headers: SAME })).status, 303);
            const r = await t.get(`/internal/households/${id}/chat-context`, { bearer: serviceToken(t, ['food.household.read']) });
            assert.strictEqual(r.status, 200, r.text);
            const b = r.json();
            assert.strictEqual(b.source, 'OpenVibe.Food household');
            assert.ok(b.text.includes('Plan "Our week": 2 people, 3 days'), b.text);
            assert.ok(b.text.includes('Still to buy:'));
            assert.match(b.text, /The owner's cupboard: .*rice/i);
            assert.match(b.text, /lee's cupboard: .*onion/i);
            assert.strictEqual((await t.get(`/internal/households/${id}/chat-context`, { bearer: serviceToken(t, ['food.pantry.read']) })).status, 403, 'without the capability');
            assert.strictEqual((await t.get(`/internal/households/${id}/chat-context`, { as: kim })).status, 403, 'never a person');
            assert.strictEqual((await t.get('/internal/households/pln_00000000000000000000000000/chat-context', { bearer: serviceToken(t, ['food.household.read']) })).status, 404);
        });

        await check('the owner removes someone, or someone leaves: they are taken out of the room too, the owner stays', async () => {
            const slug = `household-${id.slice(-10).toLowerCase()}`;
            for (const who of [ana, bo]) assert.strictEqual((await t.get(`/plan/join/${secret}`, { as: who, method: 'POST', form: {}, headers: SAME })).status, 303);
            const from = chat.calls.length;
            const removed = await t.get(`/plan/p/${id}/remove`, { as: kim, method: 'POST', form: { member: `user:${lee.subject}` }, headers: SAME });
            assert.strictEqual(removed.status, 303, 'the owner may still remove');
            const out = chat.calls.slice(from).find((c) => c.url === `/api/chat/rooms/${slug}/members`);
            assert.ok(out, 'the owner takes them out of the room');
            assert.deepStrictEqual(out.json, { subject: lee.subject, role: 'none' });
            assert.strictEqual(callerOf(out), kim.subject, 'as the owner');
            assert.ok(!(await t.get(`/plan/p/${id}`, { as: lee })).text.includes(`/r/${slug}`), 'no room link for them any more');
            const ctxText = (await t.get(`/internal/households/${id}/chat-context`, { bearer: serviceToken(t, ['food.household.read']) })).json().text;
            assert.ok(!/lee/.test(ctxText), 'Pantry no longer reads them');

            const left = await t.get(`/plan/p/${id}/leave`, { as: ana, method: 'POST', form: {}, headers: SAME });
            assert.strictEqual(left.status, 303, 'a member may still leave');
            const leave = chat.calls.find((c) => c.url === `/api/chat/rooms/${slug}/leave`);
            assert.ok(leave, 'they leave the room themselves');
            assert.strictEqual(callerOf(leave), ana.subject, 'as themselves');

            // Chat cannot answer: the household's own rows still change, for the owner and for someone leaving.
            chat.state.down = true;
            try {
                assert.strictEqual((await t.get(`/plan/p/${id}/leave`, { as: bo, method: 'POST', form: {}, headers: SAME })).status, 303);
                await ownerView(t, id, kim);              // the sync this starts tries bo again, and Chat is still down
                const owner = await t.get(`/plan/p/${id}`, { as: kim });
                assert.strictEqual(owner.status, 200);
                assert.ok(!owner.text.includes(`user:${bo.subject}`) && !owner.text.includes(`user:${ana.subject}`) && !owner.text.includes(`user:${lee.subject}`), 'nobody removed is listed');
                assert.ok(owner.text.includes(`href="https://openvibe.chat/r/${slug}"`), 'the owner keeps the room');
            } finally { chat.state.down = false; }
            const before = chat.calls.length;
            assert.strictEqual((await t.get(`/plan/p/${id}/remove`, { as: kim, method: 'POST', form: { member: `user:${kim.subject}` }, headers: SAME })).status, 303);
            assert.strictEqual((await t.get(`/plan/p/${id}/remove`, { as: kim, method: 'POST', form: { member: 'user:usr_somebody_not_here' }, headers: SAME })).status, 303);
            assert.ok(!chat.calls.slice(before).some((c) => c.json && c.json.role === 'none'), 'nobody outside the household, and never the owner, is taken out');
        });

        await check('someone who left or was removed while Chat was down is taken out by the owner\'s next sync; a rejoin is not', async () => {
            const slug = `household-${id.slice(-10).toLowerCase()}`;
            const leaves = async () => (await t.ctx.s.db.many('SELECT member FROM food_household_chat_leaves WHERE plan_id = $1 ORDER BY member', [id])).map((r) => r.member);
            // bo left above while Chat was down: still in the room, and recorded to be taken out.
            assert.ok(!['none', 'left'].includes(roomRoleOf(chat.calls, slug, bo)), 'Chat never heard that bo left');
            assert.deepStrictEqual(await leaves(), [`user:${bo.subject}`]);
            // lee rejoins, and is removed again while Chat is down; ana rejoins and stays.
            for (const who of [lee, ana]) assert.strictEqual((await t.get(`/plan/join/${secret}`, { as: who, method: 'POST', form: {}, headers: SAME })).status, 303);
            chat.state.down = true;
            try {
                assert.strictEqual((await t.get(`/plan/p/${id}/remove`, { as: kim, method: 'POST', form: { member: `user:${lee.subject}` }, headers: SAME })).status, 303);
            } finally { chat.state.down = false; }
            assert.deepStrictEqual(await leaves(), [`user:${bo.subject}`, `user:${lee.subject}`].sort());

            // Chat answers again: the owner's next page view (the failed removal let it sync at once) takes both out,
            // as the owner, and adds ana, who rejoined.
            const from = chat.calls.length;
            await ownerView(t, id, kim);
            const outs = chat.calls.slice(from).filter((c) => c.json && c.json.role === 'none');
            assert.deepStrictEqual(outs.map((c) => c.json.subject).sort(), [bo.subject, lee.subject].sort(), 'both are taken out');
            assert.ok(outs.every((c) => callerOf(c) === kim.subject), 'as the owner');
            assert.strictEqual(roomRoleOf(chat.calls, slug, bo), 'none');
            assert.strictEqual(roomRoleOf(chat.calls, slug, lee), 'none');
            assert.strictEqual(roomRoleOf(chat.calls, slug, ana), 'member', 'ana, back in the household, is in the room');
            assert.deepStrictEqual(await leaves(), [], 'nothing left to do');

            // Once out, never asked again.
            householdChat._reset();
            const later = chat.calls.length;
            await ownerView(t, id, kim);
            assert.ok(!chat.calls.slice(later).some((c) => c.json && c.json.role === 'none'), 'no second take-out');
        });

        await check('someone removed while the owner\'s sync is adding them ends out of the room, not back in it', async () => {
            const slug = `household-${id.slice(-10).toLowerCase()}`;
            assert.strictEqual(roomRoleOf(chat.calls, slug, ana), 'member');
            householdChat._reset();
            let release;
            chat.state.hold = new Promise((r) => { release = r; });
            const held = new Promise((r) => { chat.state.held = r; });
            const real = householdChat.syncMembers;
            let ran = null;
            householdChat.syncMembers = (...args) => { ran = real(...args); return ran; };
            try { assert.strictEqual((await t.get(`/plan/p/${id}`, { as: kim })).status, 200); } finally { householdChat.syncMembers = real; }
            await held;                                   // the sync's add of ana (read before) is on its way to Chat
            chat.state.hold = null; chat.state.held = null;
            assert.strictEqual((await t.get(`/plan/p/${id}/remove`, { as: kim, method: 'POST', form: { member: `user:${ana.subject}` }, headers: SAME })).status, 303);
            release();
            await ran;
            assert.strictEqual(roomRoleOf(chat.calls, slug, ana), 'none', 'the late add is taken back');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_chat_leaves WHERE plan_id = $1', [id]), 0);
        });

        await check('someone who leaves while the owner is starting the chat ends out of the new room', async () => {
            const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '2', days: '3', title: 'Second' }, headers: SAME });
            const id2 = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            const shared = await t.get(`/plan/p/${id2}/share`, { as: kim, method: 'POST', form: {}, headers: SAME });
            const secret2 = (/\/plan\/join\/([A-Za-z0-9_-]{43})/.exec(shared.text) || [])[1];
            assert.strictEqual((await t.get(`/plan/join/${secret2}`, { as: bo, method: 'POST', form: {}, headers: SAME })).status, 303);
            const slug2 = `household-${id2.slice(-10).toLowerCase()}`;
            let release;
            chat.state.hold = new Promise((r) => { release = r; });
            const held = new Promise((r) => { chat.state.held = r; });
            const started = t.get(`/plan/p/${id2}/chat`, { as: kim, method: 'POST', form: {}, headers: SAME });
            await held;                                   // the room is made; bo's add is on its way
            chat.state.hold = null; chat.state.held = null;
            assert.strictEqual((await t.get(`/plan/p/${id2}/leave`, { as: bo, method: 'POST', form: {}, headers: SAME })).status, 303);
            release();
            assert.strictEqual((await started).status, 303);
            assert.ok(['none', 'left'].includes(roomRoleOf(chat.calls, slug2, bo)), `bo is out of the room (${roomRoleOf(chat.calls, slug2, bo)})`);
            assert.strictEqual(roomRoleOf(chat.calls, slug2, bo), 'none', 'taken back out after the late add');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_chat_leaves WHERE plan_id = $1', [id2]), 0);
        });
    } finally { await t.close(); await chat.close(); }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
