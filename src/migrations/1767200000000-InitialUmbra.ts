import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Creates the journal tables when absent and adds release-pinning metadata to
 * existing installations without rewriting campaign JSON or decision history.
 */
export class InitialUmbraMigration1767200000000 implements MigrationInterface {
  name = "InitialUmbraMigration1767200000000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS campaign (
        id varchar PRIMARY KEY,
        state text NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS decision (
        seq serial PRIMARY KEY,
        campaign varchar NOT NULL REFERENCES campaign(id),
        version integer NOT NULL,
        actor varchar NOT NULL,
        key varchar NOT NULL,
        command text NOT NULL,
        snapshot text NOT NULL,
        "at" varchar NOT NULL,
        CONSTRAINT "UQ_umbra_campaign_version" UNIQUE (campaign, version),
        CONSTRAINT "UQ_umbra_campaign_key" UNIQUE (campaign, key)
      )
    `);
    await queryRunner.query(`ALTER TABLE campaign ADD COLUMN IF NOT EXISTS "catalogueHash" varchar`);
    await queryRunner.query(`ALTER TABLE campaign ADD COLUMN IF NOT EXISTS "modelVersion" varchar`);
    await queryRunner.query(`ALTER TABLE campaign ADD COLUMN IF NOT EXISTS forecasts text`);
    await queryRunner.query(`ALTER TABLE decision ADD COLUMN IF NOT EXISTS "catalogueHash" varchar`);
    await queryRunner.query(`ALTER TABLE decision ADD COLUMN IF NOT EXISTS "modelVersion" varchar`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_umbra_decision_campaign_version" ON decision (campaign, version)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_umbra_decision_campaign_version"`);
    await queryRunner.query(`ALTER TABLE decision DROP COLUMN IF EXISTS "modelVersion"`);
    await queryRunner.query(`ALTER TABLE decision DROP COLUMN IF EXISTS "catalogueHash"`);
    await queryRunner.query(`ALTER TABLE campaign DROP COLUMN IF EXISTS forecasts`);
    await queryRunner.query(`ALTER TABLE campaign DROP COLUMN IF EXISTS "modelVersion"`);
    await queryRunner.query(`ALTER TABLE campaign DROP COLUMN IF EXISTS "catalogueHash"`);
  }
}
