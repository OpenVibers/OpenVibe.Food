'use strict';

/**
 * Account export and deletion → Food (ADR-033; openvibe-sdk/account-data). Food holds nine things of a person's:
 * their saved meal plans, their pantry list and their recipe suggestions (plans and pantry under
 * `owner = user:usr_…`, recipe suggestions under `subject_id = user:usr_…`), and, from plan together, the households
 * they joined (`member`), the shopping-list items they ticked (`ticked_by`), the shared household pantry items they
 * added (`added_by`), the household preferences they last edited (`updated_by`), the households they let read their
 * own cupboard (`subject`) and the household rooms they still have to be taken out of (`member`). All are deleted
 * whole and nothing is kept: a plan's own members, ticks, shared pantry and preferences go with it (ON DELETE
 * CASCADE); a member's tick on someone else's plan goes, and that item shows as not yet got.
 *
 *   network.account.export_requested  plans.json, pantry.json, recipe-suggestions.json, households.json,
 *                                     shopping-ticks.json, household-pantry.json, household-preferences.json,
 *                                     household-cupboard-consent.json and household-chat-leaves.json,
 *                                     pushed to Network (POST /internal/account-exports/:id/parts) with this
 *                                     service's token.
 *   network.account.deleted           the same rows go, and Food confirms with counts.
 *
 * The Nominatim/Overpass cache (food_geo_cache) holds no person's rows: it is keyed by the query, not by a subject, so
 * it is neither exported nor erased (see migrations/0002_food.sql). Nothing here is a secret: no token, key or
 * credential is stored, so every column of both tables may be exported.
 */
const { createAccountData, TOPICS } = require('openvibe-sdk/account-data');

/**
 * The tables that hold a person's rows, with the value the subject column really stores. All store `user:usr_…`
 * (server/food/store.js takes the owner straight from the principal's requester).
 */
const TABLES = [
    { table: 'food_plans', subject: 'owner', value: (usr) => `user:${usr}`, file: 'plans.json' },
    { table: 'food_pantry', subject: 'owner', value: (usr) => `user:${usr}`, file: 'pantry.json' },
    { table: 'food_recipe_suggestions', subject: 'subject_id', value: (usr) => `user:${usr}`, file: 'recipe-suggestions.json' },
    // Plan together: the households a person joined, and the shopping-list items they ticked on any plan. Their own
    // plans' members and ticks go with the plan (ON DELETE CASCADE).
    { table: 'food_plan_members', subject: 'member', value: (usr) => `user:${usr}`, file: 'households.json' },
    { table: 'food_plan_ticks', subject: 'ticked_by', value: (usr) => `user:${usr}`, file: 'shopping-ticks.json' },
    // A household's shared space: the items a person added and the preferences they last edited. The household's
    // plan cascades them when its owner's account goes.
    { table: 'food_household_pantry', subject: 'added_by', value: (usr) => `user:${usr}`, file: 'household-pantry.json' },
    { table: 'food_household_preferences', subject: 'updated_by', value: (usr) => `user:${usr}`, file: 'household-preferences.json' },
    // The households a person let read their own cupboard (migrations/0016).
    { table: 'food_household_cupboard_consent', subject: 'subject', value: (usr) => `user:${usr}`, file: 'household-cupboard-consent.json' },
    // The household rooms a person left while Chat could not yet take them out (migrations/0017).
    { table: 'food_household_chat_leaves', subject: 'member', value: (usr) => `user:${usr}`, file: 'household-chat-leaves.json' },
];

/** The account-data handle for Food's store (server/db.js createStore). */
function create({ db, note = 'A pantry row names a food by its slug in server/food/foods.js.', log = console } = {}) {
    return createAccountData({
        db,
        service: 'food',
        tables: TABLES,
        /**
         * The share row names its owner, members and requests by canonical subject (jsonb), which the table map's
         * equality cannot reach: the person's own plans take their share rows with them, and their membership of
         * someone else's plan goes. Children first: share_members, transfers and requests point at shares.
         */
        extraErase: async (t, subjects) => {
            for (const subject of subjects) {
                const id = String(subject).replace(/^user:/, '');
                await t.exec("DELETE FROM share_members WHERE service='food' AND subject->>'id' = $1", [id]);
                await t.exec("DELETE FROM share_transfers WHERE service='food' AND (from_subject->>'id' = $1 OR to_subject->>'id' = $1)", [id]);
                await t.exec("DELETE FROM share_access_requests WHERE service='food' AND subject->>'id' = $1", [id]);
                await t.exec("DELETE FROM food_share_defaults WHERE subject = $1", [id]);
            }
            for (const subject of subjects) {
                const id = String(subject).replace(/^user:/, '');
                const owned = await t.many("SELECT kind, resource_id FROM shares WHERE service='food' AND owner_subject->>'id' = $1", [id]);
                for (const row of owned) {
                    await t.exec("DELETE FROM share_members WHERE service='food' AND kind=$1 AND resource_id=$2", [row.kind, row.resource_id]);
                    await t.exec("DELETE FROM share_transfers WHERE service='food' AND kind=$1 AND resource_id=$2", [row.kind, row.resource_id]);
                    await t.exec("DELETE FROM share_access_requests WHERE service='food' AND kind=$1 AND resource_id=$2", [row.kind, row.resource_id]);
                    await t.exec("DELETE FROM shares WHERE service='food' AND kind=$1 AND resource_id=$2", [row.kind, row.resource_id]);
                }
            }
        },
        note,
        log,
    });
}

module.exports = { create, TABLES, TOPICS };
