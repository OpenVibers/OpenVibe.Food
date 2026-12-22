'use strict';
/**
 * A household's shared pantry and preferences (migrations/0015_household_space.sql): only the plan's owner and
 * people in the household read or change it, through the API and the plan page; a signed-in reader of a public
 * plan is a viewer, never a member, and neither sees nor changes it. The household AI context carries its own
 * household's shared space and nothing from another household.
 */
const assert = require('assert');
const crypto = require('crypto');
const { serviceAuth } = require('openvibe-contracts');
const { boot, check, done } = require('./helpers/boot');
const foods = require('../server/food/foods');

const SAME = { 'sec-fetch-site': 'same-origin' };

function serviceToken(t, cap) {
    const now = Math.floor(Date.now() / 1000);
    return serviceAuth.signServiceToken({ iss: t.network.url, sub: 'svc:chat', actor_type: 'service', aud: ['openvibe.food'], cap, iat: now, exp: now + 300, jti: `tok_${crypto.randomUUID()}` }, t.network.privatePem);
}

(async () => {
    const t = await boot();
    const kim = t.network.addUser('kim');
    const lee = t.network.addUser('lee');
    const pat = t.network.addUser('pat');
    try {
        await check('a household shared pantry and preferences are member-only through the API and the page', async () => {
            const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '2', days: '3', title: 'Our week' }, headers: SAME });
            const id = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            const shared = await t.get(`/plan/p/${id}/share`, { as: kim, method: 'POST', form: {}, headers: SAME });
            const secret = (/\/plan\/join\/([A-Za-z0-9_-]{43})/.exec(shared.text) || [])[1];
            await t.get(`/plan/join/${secret}`, { as: lee, method: 'POST', form: {}, headers: SAME });

            assert.strictEqual((await t.get(`/api/v1/plans/${id}/household`)).status, 401);
            assert.strictEqual((await t.get(`/api/v1/plans/${id}/household`, { json: { pantry: ['white-rice'], preferences: 'x' }, method: 'PUT', headers: SAME })).status, 401);

            const put = await t.get(`/api/v1/plans/${id}/household`, {
                as: kim, method: 'PUT', headers: SAME,
                json: { pantry: ['white-rice', 'canned-beans', 'white-rice'], preferences: '  No peanuts; cheap dinners.  ' },
            });
            assert.strictEqual(put.status, 200, put.text);
            assert.deepStrictEqual(put.json(), { pantry: ['canned-beans', 'white-rice'], preferences: 'No peanuts; cheap dinners.' });

            const got = await t.get(`/api/v1/plans/${id}/household`, { as: lee });
            assert.strictEqual(got.status, 200, got.text);
            assert.deepStrictEqual(got.json(), { pantry: ['canned-beans', 'white-rice'], preferences: 'No peanuts; cheap dinners.' });

            const page = await t.get(`/plan/p/${id}`, { as: lee });
            assert.strictEqual(page.status, 200);
            assert.ok(page.text.includes('id="household-space"') && page.text.includes('Shared pantry and preferences'));
            assert.ok(page.text.includes('value="white-rice" checked') && page.text.includes('canned-beans'));
            assert.ok(page.text.includes('No peanuts; cheap dinners.'));

            const saved = await t.get(`/plan/p/${id}/household`, {
                as: lee, method: 'POST', headers: SAME,
                form: { pantry: ['onion-3lb', 'canned-beans'], preferences: ' Vegetarian weekdays. ' },
            });
            assert.strictEqual(saved.status, 303, saved.text.slice(0, 200));
            assert.match(saved.headers.get('location'), /saved=household/);
            assert.deepStrictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: kim })).json(), {
                pantry: ['canned-beans', 'onion-3lb'], preferences: 'Vegetarian weekdays.',
            });

            const badFood = await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { pantry: ['unicorn-steak'] } });
            assert.strictEqual(badFood.status, 422);
            assert.strictEqual(badFood.json().code, 'food.household.unknown_item');
            const tooMany = await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { pantry: Array.from({ length: 201 }, () => 'white-rice') } });
            assert.strictEqual(tooMany.status, 422);
            const longPrefs = await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { preferences: 'x'.repeat(1001) } });
            assert.strictEqual(longPrefs.status, 422);
            assert.strictEqual(longPrefs.json().code, 'food.household.invalid');
            assert.deepStrictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: lee })).json(), {
                pantry: ['canned-beans', 'onion-3lb'], preferences: 'Vegetarian weekdays.',
            });

            // A signed-in reader of a public plan is a viewer, never a household member.
            await t.ctx.sharing.setAudience(`user:${kim.subject}`, id, 'public');
            const view = await t.get(`/plan/p/${id}`, { as: pat });
            assert.strictEqual(view.status, 200);
            assert.ok(!view.text.includes('id="household-space"'), 'the viewer never sees the shared space');
            assert.ok(!view.text.includes('Vegetarian weekdays.'));
            assert.strictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: pat })).status, 403);
            assert.strictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: pat, method: 'PUT', headers: SAME, json: { preferences: 'takeover' } })).status, 403);
            assert.strictEqual((await t.get(`/plan/p/${id}/household`, { as: pat, method: 'POST', headers: SAME, form: { preferences: 'takeover' } })).status, 403);
        });

        await check('the household AI context carries only this household shared space', async () => {
            const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '2', days: '3', title: 'Our week' }, headers: SAME });
            const id = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { pantry: ['canned-beans', 'onion-3lb'], preferences: 'Vegetarian weekdays.' } });

            const r = await t.get(`/internal/households/${id}/chat-context`, { bearer: serviceToken(t, ['food.household.read']) });
            assert.strictEqual(r.status, 200, r.text);
            const text = r.json().text;
            assert.ok(text.includes(`Shared household pantry: ${foods.getFood('canned-beans').name}, ${foods.getFood('onion-3lb').name}.`), text);
            assert.ok(text.includes('Household preferences: Vegetarian weekdays.'), text);

            const other = await t.get('/plan', { as: pat, method: 'POST', form: { people: '1', days: '2', title: 'Other house' }, headers: SAME });
            const otherId = new URL(other.headers.get('location'), t.base).searchParams.get('saved');
            await t.get(`/api/v1/plans/${otherId}/household`, { as: pat, method: 'PUT', headers: SAME, json: { pantry: ['onion-3lb'], preferences: 'Only pat' } });
            const clean = await t.get(`/internal/households/${id}/chat-context`, { bearer: serviceToken(t, ['food.household.read']) });
            assert.ok(clean.json().text.includes('Vegetarian weekdays.'));
            assert.ok(!clean.json().text.includes('Only pat'), 'nothing from another household leaks into this one');
        });
    } finally { await t.close(); }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
