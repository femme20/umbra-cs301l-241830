import {
  DataSource,
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
} from "typeorm";
import {
  Injectable,
  ConflictException,
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createClient } from "redis";
import { Command, State, decide, opening, view } from "./night";
import { Counter } from "prom-client";
import { catalogueHash, modelMetadata } from "./sky";
import { InitialUmbraMigration1767200000000 } from "./migrations/1767200000000-InitialUmbra";
@Entity()
export class Campaign {
  @PrimaryColumn() id!: string;
  @Column("simple-json") state!: State;
  @Column({ nullable: true }) catalogueHash?: string;
  @Column({ nullable: true }) modelVersion?: string;
  @Column("simple-json", { nullable: true }) forecasts?: Record<string, number>;
}
@Entity()
@Index(["campaign", "version"], { unique: true })
@Index(["campaign", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() campaign!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column() at!: string;
  @Column({ nullable: true }) catalogueHash?: string;
  @Column({ nullable: true }) modelVersion?: string;
}
const url = process.env.DATABASE_URL;
const common = {
  entities: [Campaign, Decision],
  migrations: [InitialUmbraMigration1767200000000],
  migrationsRun: Boolean(url),
  synchronize: !url,
};
export const db = new DataSource(
  url
    ? { type: "postgres", url, ...common }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "umbra.sqlite",
        autoSave: true,
        ...common,
      },
);
const hits = new Counter({
  name: "umbra_cache_reads_total",
  help: "Read paths",
  labelNames: ["result"],
});
const commits = new Counter({
  name: "umbra_decisions_total",
  help: "Decisions",
  labelNames: ["action"],
});
const cache = process.env.REDIS_URL
  ? createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true })
  : null;
cache?.on("error", () => console.warn("Cache offline"));

function canonicalCommand(c: Command) {
  const base: any = { key: c.key, version: c.version, action: c.action };
  if (c.action === "plan") base.sites = [...(c.sites ?? [])].sort();
  if (c.action === "report") {
    base.station = c.station;
    base.kind = c.kind;
    base.revision = c.revision;
    if (c.kind === "HIT") {
      base.start = c.start;
      base.end = c.end;
    }
  }
  return JSON.stringify(base);
}
export async function init() {
  await db.initialize();
  if (cache)
    void cache.connect().catch(() => console.warn("Cache unavailable"));
}
@Injectable()
export class Ledger {
  private tail = Promise.resolve();
  async events(id: string, upto?: number) {
    try {
      const events = await db
        .getRepository(Decision)
        .find({ where: { campaign: id }, order: { version: "ASC" } });
      if (upto !== undefined) {
        if (!Number.isSafeInteger(upto) || upto < 0 || upto > (events.at(-1)?.version ?? 0))
          throw new BadRequestException("Unknown version");
        return events.filter((event) => event.version <= upto);
      }
      return events;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException("Campaign journal is temporarily unavailable");
    }
  }
  async readResult(id: string, cut?: number) {
    const k = "campaign:" + id;
    let cacheStatus: "HIT" | "MISS" | "BYPASS" | "OFF" =
      cut !== undefined ? "BYPASS" : cache ? "MISS" : "OFF";
    const cached = cut === undefined && cache?.isReady
      ? await cache.get(k).catch(() => null)
      : null;
    if (cached) {
      cacheStatus = "HIT";
      hits.inc({ result: "hit" });
      return { data: JSON.parse(cached), cache: cacheStatus };
    }
    if (cut === undefined && cache) hits.inc({ result: "miss" });
    try {
      const campaign = await db.getRepository(Campaign).findOneBy({ id });
      let state = campaign?.state ?? opening();
      if (cut !== undefined) {
        if (!Number.isInteger(cut) || cut < 0 || cut > state.version)
          throw new BadRequestException("Unknown version");
        state =
          (await db.getRepository(Decision).find({
            where: { campaign: id },
            order: { version: "ASC" },
          })).filter((event) => event.version <= cut).at(-1)?.snapshot ?? opening();
      }
      const data = view(state);
      if (cut === undefined && cache?.isReady)
        await cache.set(k, JSON.stringify(data), { EX: 20 }).catch(() => null);
      return { data, cache: cacheStatus };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException("Campaign store is temporarily unavailable");
    }
  }
  async read(id: string, cut?: number) {
    return (await this.readResult(id, cut)).data;
  }
  async applyResult(id: string, c: Command, actor: string) {
    const run = () =>
      db.transaction(async (manager) => {
        const repo = manager.getRepository(Campaign);
        if (url)
          await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [id]);
        let night = await repo.findOne({
          where: { id },
          ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        if (!night) {
          const state = opening();
          night = repo.create({
            id,
            state,
            catalogueHash: state.catalogueHash,
            modelVersion: state.modelVersion,
            forecasts: state.forecasts,
          });
        }
        const journal = manager.getRepository(Decision);
        const prev = await journal.findOneBy({ campaign: id, key: c.key });
        if (prev) {
          if (prev.actor !== actor || canonicalCommand(prev.command) !== canonicalCommand(c))
            throw new ConflictException("Key taken");
          return { data: view(prev.snapshot), replayed: true };
        }
        night.state = decide(night.state, c, actor);
        night.catalogueHash ??= night.state.catalogueHash ?? catalogueHash;
        night.modelVersion ??= night.state.modelVersion ?? modelMetadata.version;
        night.forecasts ??= night.state.forecasts;
        await repo.save(night);
        await journal.insert({
          campaign: id,
          version: night.state.version,
          key: c.key,
          actor,
          command: c,
          snapshot: night.state,
          at: new Date().toISOString(),
          catalogueHash: night.catalogueHash,
          modelVersion: night.modelVersion,
        });
        return { data: view(night.state), replayed: false };
      });
    const op = url ? run() : this.tail.then(run);
    if (!url)
      this.tail = op.then(
        () => {},
        () => {},
      );
    let result: { data: ReturnType<typeof view>; replayed: boolean };
    try {
      result = await op;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException("Campaign store is temporarily unavailable");
    }
    if (!result.replayed) {
      commits.inc({ action: c.action });
      if (cache?.isReady) await cache.del("campaign:" + id).catch(() => null);
    }
    return result;
  }
  async apply(id: string, c: Command, actor: string) {
    return (await this.applyResult(id, c, actor)).data;
  }
}
