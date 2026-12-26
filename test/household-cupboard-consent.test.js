'use strict';
/**
 * A person's own cupboard and the household's AI (migrations/0016_household_cupboard_consent.sql): Pantry reads a
 * member's or the owner's own cupboard only after that person says yes for this household. No row is no, so a
 * household made before the change shares nobody's cupboard; a no takes effect on the next read; leaving, being
 * removed or rejoining asks again; a yes from someone no longer in the household is refused in the write itself;
 * the choice is exported and erased with the account; a no saved while Chat reads the context keeps the cupboard out
 * of that read; a hand-over ends the old owner's yes and handing the plan back does not revive one.
 */
const assert = require('assert');
const crypto = require('crypto');
const { serviceAuth } = require('openvibe-contracts');
const { boot, check, done } = require('./helpers/boot');

const SAME = { 'sec-fetch-site': 'same-origin' };

function serviceToken(t) {
    const now = Math.floor(Date.now() / 1000);
    return serviceAuth.signServiceToken({ iss: t.network.url, sub: 'svc:chat', actor_type: 'service', aud: ['openvibe.food'], cap: ['food.household.read'], iat: now, exp: now + 300, jti: `tok_${crypto.randomUUID()}` }, t.network.privatePem);
}

(async () => {
    const t = await boot();
    const kim = t.network.addUser('kim');
    const lee = t.network.addUser('lee');
    const sam = t.network.addUser('sam');
    const context = async (id) => {
        const r = await t.get(`/internal/households/${id}/chat-context`, { bearer: serviceToken(t) });
        assert.strictEqual(r.status, 200, r.text);
        return r.json().text;
    };
    const cupboard = (id, who, share) => t.get(`/plan/p/${id}/cupboard`, { as: who, method: 'POST', form: { share: share ? '1' : '0' }, headers: SAME });
    let id = null;
    let secret = null;
    try {
        await check('a household with no choices made sends nobody\'s own cupboard to Pantry', async () => {
            const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '2', days: '3', title: 'Our week' }, headers: SAME });
            id = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            const shared = await t.get(`/plan/p/${id}/share`, { as: kim, method: 'POST', form: {}, headers: SAME });
            secret = (/\/plan\/join\/([A-Za-z0-9_-]{43})/.exec(shared.text) || [])[1];
            const join = await t.get(`/plan/join/${secret}`, { as: lee });
            assert.ok(join.text.includes('Your own cupboard stays private unless you choose to share it.'), 'the join page says so');
            assert.strictEqual((await t.get(`/plan/join/${secret}`, { as: lee, method: 'POST', form: {}, headers: SAME })).status, 303);
            await t.get('/api/v1/pantry', { json: { items: ['white-rice'] }, method: 'PUT', as: kim, headers: SAME });
            await t.get('/api/v1/pantry', { json: { items: ['onion-3lb'] }, method: 'PUT', as: lee, headers: SAME });

            const text = await context(id);
            assert.match(text, /The owner's cupboard: not shared\./);
            assert.match(text, /lee's cupboard: not shared\./);
            assert.doesNotMatch(text, /rice|onion/i, text);
            const page = await t.get(`/plan/p/${id}`, { as: lee });
            assert.ok(page.text.includes('Your own cupboard is private.'));
            assert.ok(page.text.includes('Share my cupboard with Pantry'));
        });

        await check('a yes shares only that person\'s cupboard; a no stops it on the next read; twice is once', async () => {
            assert.strictEqual((await cupboard(id, lee, true)).status, 303);
            assert.strictEqual((await cupboard(id, lee, true)).status, 303, 'a second press is the same yes');
            let text = await context(id);
            assert.match(text, /lee's cupboard: .*onion/i);
            assert.match(text, /The owner's cupboard: not shared\./, 'one person\'s yes is not the owner\'s');
            const page = await t.get(`/plan/p/${id}?saved=cupboard`, { as: lee });
            assert.ok(page.text.includes('Stop sharing my cupboard'));
            assert.ok(page.text.includes('Pantry can see your cupboard now.'));
            assert.strictEqual((await cupboard(id, lee, false)).status, 303);
            text = await context(id);
            assert.doesNotMatch(text, /onion/i, 'withdrawn at once');
            assert.match(text, /lee's cupboard: not shared\./);
        });

        await check('leaving ends the yes, and a rejoin starts private again', async () => {
            await cupboard(id, lee, true);
            assert.match(await context(id), /onion/i);
            assert.strictEqual((await t.get(`/plan/p/${id}/leave`, { as: lee, method: 'POST', form: {}, headers: SAME })).status, 303);
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_cupboard_consent WHERE subject = $1', [`user:${lee.subject}`]), 0);
            assert.strictEqual((await t.get(`/plan/join/${secret}`, { as: lee, method: 'POST', form: {}, headers: SAME })).status, 303);
            const text = await context(id);
            assert.doesNotMatch(text, /onion/i, text);
            assert.match(text, /lee's cupboard: not shared\./);
        });

        await check('the owner removing a member ends their yes; a yes from outside the household is refused', async () => {
            await cupboard(id, lee, true);
            assert.strictEqual((await t.get(`/plan/p/${id}/remove`, { as: kim, method: 'POST', form: { member: `user:${lee.subject}` }, headers: SAME })).status, 303);
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_cupboard_consent WHERE plan_id = $1', [id]), 0);
            // The page check passed, then the person was removed: the write itself still refuses the yes.
            const store = require('../server/food/store');
            assert.strictEqual(await store.setCupboardConsent(t.ctx.s, id, `user:${lee.subject}`, true), false);
            assert.strictEqual(await store.setCupboardConsent(t.ctx.s, id, `user:${sam.subject}`, true), false);
            assert.notStrictEqual((await cupboard(id, sam, true)).status, 303, 'a stranger cannot say yes');
            assert.strictEqual(await t.ctx.s.db.value('SELECT count(*)::int FROM food_household_cupboard_consent WHERE plan_id = $1', [id]), 0);
        });

        await check('the owner says yes for themself, and the choice goes with their account', async () => {
            assert.strictEqual((await cupboard(id, kim, true)).status, 303);
            assert.match(await context(id), /The owner's cupboard: .*rice/i);
            const { TABLES } = require('../server/identity/account-data');
            const row = TABLES.find((x) => x.table === 'food_household_cupboard_consent');
            assert.ok(row && row.subject === 'subject' && row.value(kim.subject) === `user:${kim.subject}`, 'exported and erased by subject');
        });

        await check('a no saved while Pantry\'s context is being read keeps that cupboard out of it', async () => {
            assert.match(await context(id), /The owner's cupboard: .*rice/i, 'the owner said yes above');
            // Chat asks for the context; the owner's "Stop sharing" is saved just before Food reads any cupboard.
            const store = require('../server/food/store');
            const db = t.ctx.s.db;
            const many = db.many;
            let armed = true;
            db.many = async function (sql, params) {
                if (armed && /food_pantry\b/.test(sql)) { armed = false; await store.setCupboardConsent(t.ctx.s, id, `user:${kim.subject}`, false); }
                return many.call(this, sql, params);
            };
            let text;
            try { text = await context(id); } finally { db.many = many; }
            assert.strictEqual(armed, false, 'the no was saved during the read');
            assert.doesNotMatch(text, /rice/i, text);
            assert.match(text, /The owner's cupboard: not shared\./);
        });

        await check('a hand-over ends the old owner\'s yes, and handing the plan back does not bring one back', async () => {
            const shareApi = (as, sub, json) => t.get(`/api/v1/plan/${id}/share${sub}`, { as, method: 'POST', json, headers: { 'x-requested-with': 'ov-share' } });
            const handOver = async (from, to) => {
                assert.strictEqual((await shareApi(from, '/transfer', { to: { subject: { type: 'user', id: to.subject } }, keep_access: true })).status, 201);
                const tr = await t.ctx.s.db.maybe("SELECT id FROM share_transfers WHERE resource_id = $1 AND state = 'pending'", [id]);
                assert.strictEqual((await shareApi(to, '/transfer/accept', { transfer_id: tr.id })).status, 200);
            };
            assert.strictEqual((await t.get(`/plan/join/${secret}`, { as: lee, method: 'POST', form: {}, headers: SAME })).status, 303);
            assert.strictEqual((await cupboard(id, lee, true)).status, 303);
            assert.strictEqual((await cupboard(id, kim, true)).status, 303);
            await handOver(kim, sam);
            const subjects = async () => (await t.ctx.s.db.many('SELECT subject FROM food_household_cupboard_consent WHERE plan_id = $1 ORDER BY subject', [id])).map((r) => r.subject);
            assert.deepStrictEqual(await subjects(), [`user:${lee.subject}`], 'the old owner\'s yes went; a member\'s stays');
            let text = await context(id);
            assert.match(text, /lee's cupboard: .*onion/i);
            assert.doesNotMatch(text, /rice/i, text);
            // The row a yes leaves when the old owner pressed it while the hand-over committed on PostgreSQL (its
            // owner check read the plan before the hand-over did): the person is neither owner nor member now.
            await t.ctx.s.db.exec('INSERT INTO food_household_cupboard_consent (plan_id, subject, granted_at) VALUES ($1, $2, $3)', [id, `user:${kim.subject}`, t.ctx.s.iso()]);
            await handOver(sam, kim);
            text = await context(id);
            assert.match(text, /The owner's cupboard: not shared\./, text);
            assert.doesNotMatch(text, /rice/i, text);
            assert.deepStrictEqual(await subjects(), [`user:${lee.subject}`]);
        });
    } finally { await t.close(); }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
