-- phase: expand
-- OpenVibe.Food: a household member's own say over their personal cupboard (server/food/household-chat.js). Pantry,
-- the household chat's AI member, reads a person's own cupboard (food_pantry) only while this row says they chose to
-- share it with this household. No row means no: households made before this table share nobody's cupboard until
-- each person says yes. Leaving or being removed from the household, or handing the plan to a new owner, drops the
-- row, so a rejoin asks again. The row goes with the plan (ON DELETE CASCADE) and with the person's account (export
-- and erasure, server/identity/account-data.js). Nothing here is a credential, key or token.

CREATE TABLE food_household_cupboard_consent (
    plan_id    text COLLATE "C" NOT NULL REFERENCES food_plans (id) ON DELETE CASCADE,
    subject    text COLLATE "C" NOT NULL,          -- user:usr_…, the owner or a member of this household
    granted_at text COLLATE "C" NOT NULL,
    PRIMARY KEY (plan_id, subject)
);
CREATE INDEX food_household_cupboard_consent_by_person ON food_household_cupboard_consent (subject);
