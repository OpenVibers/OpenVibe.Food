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
    const sam = t.network.addUser('sam');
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

        await check('saving one field keeps the other, authorship stays, and revoked members lose the shared space', async () => {
            const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '3', days: '2', title: 'Our notes' }, headers: SAME });
            const id = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { pantry: ['canned-beans', 'white-rice'], preferences: 'No peanuts.' } });
            const shared = await t.get(`/plan/p/${id}/share`, { as: kim, method: 'POST', form: {}, headers: SAME });
            const secret = (/\/plan\/join\/([A-Za-z0-9_-]{43})/.exec(shared.text) || [])[1];
            await t.get(`/plan/join/${secret}`, { as: lee, method: 'POST', form: {}, headers: SAME });

            // Another member adds oatmeal; saving only the note must not replace the pantry.
            await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { pantry: ['canned-beans', 'oatmeal', 'white-rice'] } });
            const note = await t.get(`/plan/p/${id}/household`, { as: lee, method: 'POST', headers: SAME, form: { section: 'preferences', preferences: ' Nut-free. ' } });
            assert.strictEqual(note.status, 303, note.text);
            assert.deepStrictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: lee })).json(), { pantry: ['canned-beans', 'oatmeal', 'white-rice'], preferences: 'Nut-free.' });
            const prefBefore = await t.ctx.s.db.maybe('SELECT preferences, updated_by, updated_at FROM food_household_preferences WHERE plan_id = $1', [id]);
            assert.strictEqual(prefBefore.updated_by, `user:${lee.subject}`);
            const oatBefore = await t.ctx.s.db.maybe("SELECT added_by, added_at FROM food_household_pantry WHERE plan_id = $1 AND item = 'oatmeal'", [id]);
            assert.strictEqual(oatBefore.added_by, `user:${kim.subject}`);

            // Saving only the pantry leaves the note and its author, and kept items keep who added them.
            const pantry = await t.get(`/plan/p/${id}/household`, { as: kim, method: 'POST', headers: SAME, form: { section: 'pantry', pantry: ['canned-beans', 'oatmeal', 'onion-3lb', 'white-rice'] } });
            assert.strictEqual(pantry.status, 303, pantry.text);
            assert.deepStrictEqual(await t.ctx.s.db.maybe('SELECT preferences, updated_by, updated_at FROM food_household_preferences WHERE plan_id = $1', [id]), prefBefore);
            assert.deepStrictEqual(await t.ctx.s.db.maybe("SELECT added_by, added_at FROM food_household_pantry WHERE plan_id = $1 AND item = 'oatmeal'", [id]), oatBefore);

            // The API's partial save preserves the untouched field too, and resubmitting the same note keeps its author.
            await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { preferences: 'No peanuts.' } });
            assert.deepStrictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: lee })).json(), { pantry: ['canned-beans', 'oatmeal', 'onion-3lb', 'white-rice'], preferences: 'No peanuts.' });
            const same = await t.get(`/plan/p/${id}/household`, { as: lee, method: 'POST', headers: SAME, form: { section: 'preferences', preferences: 'No peanuts.' } });
            assert.strictEqual(same.status, 303, same.text);
            assert.strictEqual((await t.ctx.s.db.maybe('SELECT updated_by FROM food_household_preferences WHERE plan_id = $1', [id])).updated_by, `user:${kim.subject}`);

            const shareCall = (as, o = {}) => t.get(`/api/v1/plan/${encodeURIComponent(id)}/share`, { as, ...o, headers: { 'x-requested-with': 'ov-share', ...(o.headers || {}) } });
            const setShare = async (body) => {
                const first = await shareCall(kim);
                assert.strictEqual(first.status, 200, first.text);
                const out = await shareCall(kim, { method: 'PUT', json: body, headers: { 'if-match': first.headers.get('etag') } });
                assert.strictEqual(out.status, 200, out.text);
            };

            // A Specific-people editor can use the shared space while their share grant is current.
            await setShare({ audience: 'people', members: [{ name: 'sam', role: 'editor' }] });
            assert.strictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: sam })).status, 200);
            assert.strictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: sam, method: 'PUT', headers: SAME, json: { preferences: 'Sam note.' } })).status, 200);
            await setShare({ audience: 'people', members: [] });
            assert.ok([403, 404].includes((await t.get(`/api/v1/plans/${id}/household`, { as: sam })).status), 'a removed specific-people member loses the shared space');
            assert.ok([403, 404].includes((await t.get(`/api/v1/plans/${id}/household`, { as: sam, method: 'PUT', headers: SAME, json: { preferences: 'takeover' } })).status));

            // Moving the audience off Specific people revokes a legacy join-link member's access to the private space.
            await setShare({ audience: 'private', members: [] });
            assert.strictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: lee })).status, 403);
            assert.strictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: lee, method: 'PUT', headers: SAME, json: { preferences: 'takeover' } })).status, 403);
            assert.strictEqual((await t.get(`/plan/p/${id}/household`, { as: lee, method: 'POST', headers: SAME, form: { section: 'preferences', preferences: 'takeover' } })).status, 403);
            const leePage = await t.get(`/plan/p/${id}`, { as: lee });
            assert.strictEqual(leePage.status, 200);
            assert.ok(!leePage.text.includes('id="household-space"'), 'a revoked member page shows no shared space');
            assert.ok(!leePage.text.includes('Sam note.'), 'no private note leaks to the revoked member');
        });

        await check('disjoint pantry forms keep both additions or refuse a stale revision, and identical notes keep the first author', async () => {
            const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '2', days: '3', title: 'Concurrent household' }, headers: SAME });
            const id = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            const shared = await t.get(`/plan/p/${id}/share`, { as: kim, method: 'POST', form: {}, headers: SAME });
            const secret = (/\/plan\/join\/([A-Za-z0-9_-]{43})/.exec(shared.text) || [])[1];
            await t.get(`/plan/join/${secret}`, { as: lee, method: 'POST', form: {}, headers: SAME });
            await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { pantry: ['canned-beans', 'white-rice'], preferences: 'Old note.' } });

            // A rendered form carries the revision it was built from: the second stale form is refused.
            const page = await t.get(`/plan/p/${id}`, { as: kim });
            const revisions = [...page.text.matchAll(/<input type="hidden" name="revision" value="([^"]+)"/g)].map((m) => m[1]);
            assert.strictEqual(revisions.length, 2, 'both shared-space forms carry their revision');
            const pantryRev = revisions[1];
            const first = await t.get(`/plan/p/${id}/household`, { as: kim, method: 'POST', headers: SAME, form: { section: 'pantry', revision: pantryRev, pantry: ['canned-beans', 'oatmeal', 'white-rice'] } });
            assert.strictEqual(first.status, 303, first.text);
            const stale = await t.get(`/plan/p/${id}/household`, { as: lee, method: 'POST', headers: SAME, form: { section: 'pantry', revision: pantryRev, pantry: ['canned-beans', 'dried-beans', 'white-rice'] } });
            assert.strictEqual(stale.status, 409, 'a stale pantry revision is refused rather than erasing the other edit');
            assert.deepStrictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: kim })).json().pantry, ['canned-beans', 'oatmeal', 'white-rice']);

            // Pantry-only edits without a rendered revision merge disjoint additions in either order.
            for (const [a, b] of [[['oatmeal', 'canned-beans'], ['dried-beans', 'canned-beans']], [['dried-beans', 'canned-beans'], ['oatmeal', 'canned-beans']]]) {
                await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: { pantry: ['canned-beans'] } });
                await t.get(`/plan/p/${id}/household`, { as: kim, method: 'POST', headers: SAME, form: { section: 'pantry', pantry: a } });
                await t.get(`/plan/p/${id}/household`, { as: lee, method: 'POST', headers: SAME, form: { section: 'pantry', pantry: b } });
                assert.deepStrictEqual((await t.get(`/api/v1/plans/${id}/household`, { as: kim })).json().pantry, ['canned-beans', 'dried-beans', 'oatmeal']);
            }

            // Overlapping identical note saves are a no-op after the first, keeping its author and time.
            await t.get(`/plan/p/${id}/household`, { as: kim, method: 'POST', headers: SAME, form: { section: 'preferences', preferences: 'Shared note.' } });
            const before = await t.ctx.s.db.maybe('SELECT preferences, updated_by, updated_at FROM food_household_preferences WHERE plan_id = $1', [id]);
            const replies = await Promise.all([
                t.get(`/plan/p/${id}/household`, { as: kim, method: 'POST', headers: SAME, form: { section: 'preferences', preferences: 'Shared note.' } }),
                t.get(`/plan/p/${id}/household`, { as: lee, method: 'POST', headers: SAME, form: { section: 'preferences', preferences: 'Shared note.' } }),
            ]);
            assert.deepStrictEqual(replies.map((r) => r.status), [303, 303]);
            assert.deepStrictEqual(await t.ctx.s.db.maybe('SELECT preferences, updated_by, updated_at FROM food_household_preferences WHERE plan_id = $1', [id]), before);
        });

        await check('rendered pantry and preferences values and revisions stay from one read in both read orders', async () => {
            const posted = await t.get('/plan', { as: kim, method: 'POST', form: { people: '2', days: '3', title: 'Snapshot household' }, headers: SAME });
            const id = new URL(posted.headers.get('location'), t.base).searchParams.get('saved');
            const shared = await t.get(`/plan/p/${id}/share`, { as: kim, method: 'POST', form: {}, headers: SAME });
            const secret = (/\/plan\/join\/([A-Za-z0-9_-]{43})/.exec(shared.text) || [])[1];
            await t.get(`/plan/join/${secret}`, { as: lee, method: 'POST', form: {}, headers: SAME });
            const api = async (body) => await t.get(`/api/v1/plans/${id}/household`, { as: kim, method: 'PUT', headers: SAME, json: body });
            await api({ pantry: ['canned-beans', 'white-rice'], preferences: 'Old note.' });

            const store = require('../server/food/store');
            const orig = {
                getHouseholdPantry: store.getHouseholdPantry, householdPantryRevision: store.householdPantryRevision,
                householdPantryState: store.householdPantryState, setHouseholdPantry: store.setHouseholdPantry,
                getHouseholdPreferences: store.getHouseholdPreferences, householdPreferencesRevision: store.householdPreferencesRevision,
                householdPreferencesState: store.householdPreferencesState, setHouseholdPreferences: store.setHouseholdPreferences,
            };
            const restore = () => Object.assign(store, orig);
            const formOf = (text, section) => {
                const re = new RegExp(`<form[^>]*class="[^"]*household-${section}-form"[^>]*>([\\s\\S]*?)<\\/form>`);
                const m = re.exec(text);
                assert.ok(m, `${section} rendered form`);
                const revision = (/name="revision" value="([^"]*)"/.exec(m[1]) || [])[1];
                if (section === 'pantry') return { revision, checked: [...m[1].matchAll(/name="pantry" value="([^"]+)" checked/g)].map((x) => x[1]) };
                return { revision, preferences: (/<textarea[^>]*name="preferences"[^>]*>([\s\S]*?)<\/textarea>/.exec(m[1]) || [])[1] || '' };
            };
            try {
                // Pantry: dummy edit between the read of the list and the read of the revision in either order.
                for (const order of ['value-first', 'revision-first']) {
                    await api({ pantry: ['canned-beans', 'white-rice'] });
                    let edit = null;
                    const editPantry = () => edit || (edit = orig.setHouseholdPantry(t.ctx.s, id, `user:${kim.subject}`, ['canned-beans', 'oatmeal', 'white-rice']));
                    if (order === 'value-first') {
                        store.getHouseholdPantry = async (session, planId) => {
                            const value = await orig.getHouseholdPantry(session, planId);
                            if (planId === id) await editPantry();
                            return value;
                        };
                        store.householdPantryRevision = async (session, planId) => {
                            if (planId === id) await editPantry();
                            return orig.householdPantryRevision(session, planId);
                        };
                        store.householdPantryState = async (session, planId) => {
                            const state = await orig.householdPantryState(session, planId);
                            if (planId === id) await editPantry();
                            return state;
                        };
                    } else {
                        store.householdPantryRevision = async (session, planId) => {
                            const revision = await orig.householdPantryRevision(session, planId);
                            if (planId === id) await editPantry();
                            return revision;
                        };
                        store.getHouseholdPantry = async (session, planId) => {
                            if (planId === id) await editPantry();
                            return orig.getHouseholdPantry(session, planId);
                        };
                        store.householdPantryState = async (session, planId) => {
                            if (planId === id) await editPantry();
                            return orig.householdPantryState(session, planId);
                        };
                    }
                    const page = await t.get(`/plan/p/${id}`, { as: kim });
                    const form = formOf(page.text, 'pantry');
                    assert.ok(form.revision, `${order}: rendered pantry revision`);
                    const saved = await t.get(`/plan/p/${id}/household`, { as: kim, method: 'POST', headers: SAME,
                        form: { section: 'pantry', revision: form.revision, pantry: form.checked } });
                    const pantry = (await t.get(`/api/v1/plans/${id}/household`, { as: kim })).json().pantry;
                    assert.ok(pantry.includes('oatmeal') && pantry.includes('canned-beans'),
                        `${order}: concurrent oatmeal and beans retained (form ${saved.status}, pantry ${JSON.stringify(pantry)})`);
                    restore();
                }

                // Preferences: dummy note edit between the read of the note and the read of its revision in either order.
                for (const order of ['value-first', 'revision-first']) {
                    await api({ preferences: 'Old note.' });
                    let edit = null;
                    const editPreferences = () => edit || (edit = orig.setHouseholdPreferences(t.ctx.s, id, `user:${lee.subject}`, 'New note.'));
                    if (order === 'value-first') {
                        store.getHouseholdPreferences = async (session, planId) => {
                            const value = await orig.getHouseholdPreferences(session, planId);
                            if (planId === id) await editPreferences();
                            return value;
                        };
                        store.householdPreferencesRevision = async (session, planId) => {
                            if (planId === id) await editPreferences();
                            return orig.householdPreferencesRevision(session, planId);
                        };
                        store.householdPreferencesState = async (session, planId) => {
                            const state = await orig.householdPreferencesState(session, planId);
                            if (planId === id) await editPreferences();
                            return state;
                        };
                    } else {
                        store.householdPreferencesRevision = async (session, planId) => {
                            const revision = await orig.householdPreferencesRevision(session, planId);
                            if (planId === id) await editPreferences();
                            return revision;
                        };
                        store.getHouseholdPreferences = async (session, planId) => {
                            if (planId === id) await editPreferences();
                            return orig.getHouseholdPreferences(session, planId);
                        };
                        store.householdPreferencesState = async (session, planId) => {
                            if (planId === id) await editPreferences();
                            return orig.householdPreferencesState(session, planId);
                        };
                    }
                    const page = await t.get(`/plan/p/${id}`, { as: kim });
                    const form = formOf(page.text, 'preferences');
                    assert.ok(form.revision, `${order}: rendered preferences revision`);
                    const saved = await t.get(`/plan/p/${id}/household`, { as: kim, method: 'POST', headers: SAME,
                        form: { section: 'preferences', revision: form.revision, preferences: form.preferences } });
                    const note = (await t.get(`/api/v1/plans/${id}/household`, { as: kim })).json().preferences;
                    assert.strictEqual(note, 'New note.', `${order}: concurrent note edit retained (form ${saved.status})`);
                    restore();
                }
            } finally {
                restore();
            }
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
