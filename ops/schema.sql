CREATE TABLE IF NOT EXISTS campaign (
 id varchar PRIMARY KEY, state text NOT NULL,
 "catalogueHash" varchar, "modelVersion" varchar, forecasts text
);
CREATE TABLE IF NOT EXISTS decision (
 seq serial PRIMARY KEY, campaign varchar NOT NULL REFERENCES campaign(id),
 version integer NOT NULL, actor varchar NOT NULL, key varchar NOT NULL,
 command text NOT NULL, snapshot text NOT NULL, "at" varchar NOT NULL,
 "catalogueHash" varchar, "modelVersion" varchar,
 UNIQUE(campaign,version), UNIQUE(campaign,key)
);
ALTER TABLE campaign ADD COLUMN IF NOT EXISTS "catalogueHash" varchar;
ALTER TABLE campaign ADD COLUMN IF NOT EXISTS "modelVersion" varchar;
ALTER TABLE campaign ADD COLUMN IF NOT EXISTS forecasts text;
ALTER TABLE decision ADD COLUMN IF NOT EXISTS "catalogueHash" varchar;
ALTER TABLE decision ADD COLUMN IF NOT EXISTS "modelVersion" varchar;
CREATE INDEX IF NOT EXISTS "IDX_umbra_decision_campaign_version" ON decision (campaign, version);
