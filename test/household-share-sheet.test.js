'use strict';
/**
 * A household reached through the Share sheet (Specific people), beside the join link:
 *
 *   - "Leave this household" is offered to a join-link member, who really leaves; somebody added with Can edit is
 *     told to ask the owner, and a leave they send answers 409 instead of pretending it worked;
 *   - the household chat is for the owner, the join-link members and the Can edit people: they are added when the
 *     room is made and when the owner opens the page later, and counted; a Can view reader is not added and gets no
 *     link to a room they are not in;
 *   - a plan from before sharing still starts its chat; a share list that cannot be read stops the chat from
 *     starting instead of making a room without them.
 */
const assert = require('assert');
const http = require('http');
const { boot, check, done } = require('./helpers/boot');
const householdChat = require('../server/food/household-chat');

const SAME = { 'sec-fetch-site': 'same-origin' };

/** A stand-in for OpenVibe.Chat's room API that records every call. */
function startChat() {
    const calls = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
            const json = body ? JSON.parse(body) : null;
            calls.push({ method: req.method, url: req.url, json });
            const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
            if (req.method === 'POST' && req.url === '/api/chat/rooms/') return send(201, { room: { slug: json.slug, role: 'owner' } });
            if (req.method === 'POST' && /\/members$/.test(req.url)) return send(200, { ok: true, role: 'member' });
            if (req.method === 'POST' && /\/ai-members$/.test(req.url)) return send(201, { id: 1, name: json.name });
            return send(404, { error: 'No such room' });
        });
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => server.close(r)) })));
}

(async () => {
    const chat = await startChat();
    const t = await boot({ env: { FOOD_CHAT_INTERNAL_URL: chat.url, FOOD_CHAT_PUBLIC_URL: 'https://openvibe.chat' } });
    const kim = t.network.addUser('kim');
    const bo = t.network.addUser('bo');
    const cy = t.network.addUser('cy');
    const di = t.network.addUser('di');
    const lee = t.network.addUser('lee');

    const call = (pathname, o = {}) => t.get(pathname, { ...o, headers: { 'x-requested-with': 'ov-share', ...(o.headers || {}) } });
    const setShare = async (id, body) => {
        const first = await call(`/api/v1/plan/${id}/share`, { as: kim });
        assert.strictEqual(first.status, 200, first.text);
        const saved = await call(`/api/v1/plan/${id}/share`, { as: kim, method: 'PUT', json: body, headers: { 'if-match': first.headers.get('etag') } });
        assert.strictEqual(saved.status, 200, saved.text);
    };
    const newPlan = async (title) => {
        const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '2', days: '2', title }, headers: SAME });
        assert.strictEqual(posted.status, 303, posted.text);
        return new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
    };
    const joinByLink = async (id, who) => {
        const shared = await t.get(`/plan/p/${id}/share`, { as: kim, method: 'POST', form: {}, headers: SAME });
        const secret = (/\/plan\/join\/([A-Za-z0-9_-]{43})/.exec(shared.text) || [])[1];
        assert.ok(secret, 'a join link');
        assert.strictEqual((await t.get(`/plan/join/${secret}`, { as: who, method: 'POST', form: {}, headers: SAME })).status, 303);
    };
    const memberCalls = (slug) => chat.calls.filter((c) => c.url === `/api/chat/rooms/${slug}/members`).map((c) => c.json.subject);

    try {
        let id;
        await check('Leave: a join-link member leaves; a Can edit person is told to ask the owner, and their leave is refused', async () => {
            id = await newPlan('Our week');
            await setShare(id, { audience: 'people', members: [{ name: 'bo', role: 'editor' }, { name: 'cy', role: 'viewer' }] });
            await joinByLink(id, lee);

            const boPage = await t.get(`/plan/p/${id}`, { as: bo });
            assert.strictEqual(boPage.status, 200, boPage.text);
            assert.ok(!boPage.text.includes(`action="/plan/p/${id}/leave"`), 'no Leave button that cannot leave');
            assert.ok(boPage.text.includes('ask the plan’s owner to remove you'));
            const left = await t.get(`/plan/p/${id}/leave`, { as: bo, method: 'POST', form: {}, headers: SAME });
            assert.strictEqual(left.status, 409, 'a leave that cannot happen says so');
            assert.match(left.text, /ask the plan’s owner/);
            assert.strictEqual((await t.get(`/plan/p/${id}`, { as: bo })).status, 200, 'their access is the owner’s to end');

            const leePage = await t.get(`/plan/p/${id}`, { as: lee });
            assert.ok(leePage.text.includes(`action="/plan/p/${id}/leave"`), 'a join-link member can leave');
        });

        await check('the household chat adds the Can edit people with the join-link members, counts them, and leaves Can view out', async () => {
            const started = await t.get(`/plan/p/${id}/chat`, { as: kim, method: 'POST', form: {}, headers: SAME });
            assert.strictEqual(started.status, 303, started.text.slice(0, 300));
            const slug = `household-${id.slice(-10).toLowerCase()}`;
            assert.deepStrictEqual(memberCalls(slug).sort(), [bo.subject, lee.subject].sort(), 'join-link and Can edit people, once each, no Can view');

            const mine = await t.get(`/plan/p/${id}`, { as: kim });
            assert.ok(mine.text.includes('A private room on OpenVibe.Chat for 3 people'), 'the owner, lee and bo');
            const boPage = await t.get(`/plan/p/${id}`, { as: bo });
            assert.ok(boPage.text.includes(`href="https://openvibe.chat/r/${slug}"`), 'a Can edit person is in the room and gets its link');
            assert.ok(boPage.text.includes('for 3 people'));
            const cyPage = await t.get(`/plan/p/${id}`, { as: cy });
            assert.strictEqual(cyPage.status, 200);
            assert.ok(!cyPage.text.includes('openvibe.chat/r/'), 'no link to a room a reader is not in');
            assert.ok(cyPage.text.includes('people who can edit it'));

            // Somebody given Can edit after the room was made is added when the owner opens the page again.
            await setShare(id, { members: [{ name: 'bo', role: 'editor' }, { name: 'cy', role: 'viewer' }, { name: 'di', role: 'editor' }] });
            householdChat._reset();
            await t.get(`/plan/p/${id}`, { as: kim });
            for (let i = 0; i < 40 && !memberCalls(slug).includes(di.subject); i++) await new Promise((r) => setTimeout(r, 50));
            assert.ok(memberCalls(slug).includes(di.subject), 'a later Can edit person is added to the room');
            assert.ok(!memberCalls(slug).includes(cy.subject));
        });

        await check('a join-link member who also has Can edit leaves the link membership and is shown the plan they still have', async () => {
            await joinByLink(id, di);
            const left = await t.get(`/plan/p/${id}/leave`, { as: di, method: 'POST', form: {}, headers: SAME });
            assert.strictEqual(left.status, 303);
            assert.strictEqual(left.headers.get('location'), `/plan/p/${id}#leave`);
            const page = await t.get(`/plan/p/${id}`, { as: di });
            assert.strictEqual(page.status, 200);
            assert.ok(page.text.includes('ask the plan’s owner to remove you'));

            const gone = await t.get(`/plan/p/${id}/leave`, { as: lee, method: 'POST', form: {}, headers: SAME });
            assert.strictEqual(gone.headers.get('location'), '/plan/saved');
            assert.strictEqual((await t.get(`/plan/p/${id}`, { as: lee })).status, 404, 'a join-link member who left is out');
        });

        await check('a plan from before sharing (no share row) still starts its chat, with its join-link members', async () => {
            const old = await newPlan('An old week');
            await joinByLink(old, lee);
            await t.ctx.s.db.exec('DELETE FROM shares WHERE service = $1 AND kind = $2 AND resource_id = $3', ['food', 'plan', old]);
            const r = await t.get(`/plan/p/${old}/chat`, { as: kim, method: 'POST', form: {}, headers: SAME });
            assert.strictEqual(r.status, 303, r.text.slice(0, 300));
            assert.deepStrictEqual(memberCalls(`household-${old.slice(-10).toLowerCase()}`), [lee.subject]);
        });

        await check('a share list that cannot be read stops the chat from starting', async () => {
            const other = await newPlan('Another week');
            await setShare(other, { audience: 'people', members: [{ name: 'bo', role: 'editor' }] });
            const real = t.ctx.sharing.editorsOf;
            t.ctx.sharing.editorsOf = async () => { throw new Error('the share store is down'); };
            try {
                const before = chat.calls.length;
                const r = await t.get(`/plan/p/${other}/chat`, { as: kim, method: 'POST', form: {}, headers: SAME });
                assert.strictEqual(r.status, 502);
                assert.ok(r.text.includes('could not read who this plan is shared with'));
                assert.strictEqual(chat.calls.length, before, 'no room without its people');
            } finally { t.ctx.sharing.editorsOf = real; }
        });
    } finally { await t.close(); await chat.close(); }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
