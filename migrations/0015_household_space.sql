-- phase: expand
-- OpenVibe.Food: a household's shared space (server/food/store.js, server/food/household-chat.js). A saved plan is
-- shared with its household; its owner and members keep one shared pantry list and one shared preferences note
-- beside the plan itself. Only the owner and people in the household read or change them; a public or link reader
-- is a viewer and sees neither. Rows go with the plan (ON DELETE CASCADE), and the person who added or last edited
-- a row is its owning subject for account export and erasure. Nothing here is a credential, key or token.

CREATE TABLE food_household_pantry (
    plan_id  text COLLATE "C" NOT NULL REFERENCES food_plans (id) ON DELETE CASCADE,
    item     text COLLATE "C" NOT NULL,           -- the food's slug in server/food/foods.js
    added_by text COLLATE "C" NOT NULL,           -- user:usr_…
    added_at text COLLATE "C" NOT NULL,
    PRIMARY KEY (plan_id, item)
);
CREATE INDEX food_household_pantry_by_person ON food_household_pantry (added_by);

CREATE TABLE food_household_preferences (
    plan_id     text COLLATE "C" PRIMARY KEY REFERENCES food_plans (id) ON DELETE CASCADE,
    preferences text NOT NULL,
    updated_by  text COLLATE "C" NOT NULL,        -- user:usr_…
    updated_at  text COLLATE "C" NOT NULL
);
CREATE INDEX food_household_preferences_by_person ON food_household_preferences (updated_by);
