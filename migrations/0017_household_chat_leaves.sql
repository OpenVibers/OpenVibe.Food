-- phase: expand
-- OpenVibe.Food: the household chat keeps exactly the household's people (server/food/household-chat.js). When
-- someone leaves a household that has a room on OpenVibe.Chat, or its owner removes them, a row here says they still
-- have to be taken out of that room. It is written in the same transaction that ends the membership and goes when Chat
-- says they are out; while Chat cannot answer (or no token was at hand), the owner's next member sync takes them out
-- with the owner's token. Rejoining the household drops the row. The row goes with the plan (ON DELETE CASCADE) and
-- with the person's account (export and erasure, server/identity/account-data.js). Nothing here is a credential.

CREATE TABLE food_household_chat_leaves (
    plan_id text COLLATE "C" NOT NULL REFERENCES food_plans (id) ON DELETE CASCADE,
    member  text COLLATE "C" NOT NULL,          -- user:usr_…, who left or was removed
    since   text COLLATE "C" NOT NULL,
    PRIMARY KEY (plan_id, member)
);
CREATE INDEX food_household_chat_leaves_by_person ON food_household_chat_leaves (member);
