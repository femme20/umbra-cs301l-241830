import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
export type Station = {
  id: string;
  x: number;
  y: number;
  zone: string;
  cost: number;
  clock: number;
  cloud: number;
  humidity: number;
  wind: number;
};
export type Body = {
  id: string;
  centre: number;
  radius: number;
  weight: number;
};
export type Sky = {
  speed: number;
  budget: number;
  limit: number;
  stations: Station[];
  hypotheses: Body[];
};
export type Report = {
  station: string;
  kind: "HIT" | "MISS" | "CLOUD";
  start?: number;
  end?: number;
  revision: number;
};
export const read = (name: string) =>
  JSON.parse(readFileSync("data/" + name + ".json", "utf8"));

const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
export const asciiCompare = (a: string, b: string) =>
  a < b ? -1 : a > b ? 1 : 0;
const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => asciiCompare(a, b))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  return value;
};

export function validateSky(world: Sky) {
  if (!world || typeof world !== "object")
    throw new BadRequestException("Invalid catalogue: expected an object");
  if (!finite(world.speed) || world.speed <= 0)
    throw new BadRequestException("Invalid catalogue: speed must be positive");
  if (!finite(world.budget) || world.budget <= 0)
    throw new BadRequestException("Invalid catalogue: budget must be positive");
  if (!Number.isInteger(world.limit) || world.limit < 1 || world.limit > 6)
    throw new BadRequestException("Invalid catalogue: limit must be 1 to 6");
  if (!Array.isArray(world.stations))
    throw new BadRequestException("Invalid catalogue: stations must be an array");
  if (world.stations.length < 6 || world.stations.length > 18)
    throw new BadRequestException("Invalid catalogue: expected 6 to 18 stations");
  if (!Array.isArray(world.hypotheses))
    throw new BadRequestException("Invalid catalogue: hypotheses must be an array");
  if (world.hypotheses.length < 3 || world.hypotheses.length > 10)
    throw new BadRequestException("Invalid catalogue: expected 3 to 10 hypotheses");
  const stationIds = new Set<string>();
  for (const s of world.stations) {
    if (!s || typeof s.id !== "string" || !s.id.trim())
      throw new BadRequestException("Invalid catalogue: station id must be non-empty");
    if (stationIds.has(s.id))
      throw new BadRequestException(`Invalid catalogue: duplicate station id "${s.id}"`);
    stationIds.add(s.id);
    if (typeof s.zone !== "string" || !s.zone.trim())
      throw new BadRequestException(`Invalid catalogue: station "${s.id}" field zone must be a non-empty string`);
    for (const field of ["x", "y", "cost", "clock", "cloud", "humidity", "wind"] as const)
      if (!finite(s[field]))
        throw new BadRequestException(`Invalid catalogue: station "${s.id}" field ${field} must be finite`);
    if (s.cost <= 0)
      throw new BadRequestException(`Invalid catalogue: station "${s.id}" field cost must be positive`);
    if (s.cloud < 0 || s.cloud > 100)
      throw new BadRequestException(`Invalid catalogue: station "${s.id}" field cloud must be in [0, 100]`);
    if (s.humidity < 0 || s.humidity > 100)
      throw new BadRequestException(`Invalid catalogue: station "${s.id}" field humidity must be in [0, 100]`);
    if (s.wind < 0)
      throw new BadRequestException(`Invalid catalogue: station "${s.id}" field wind must be non-negative`);
  }
  if (!world.stations.some((s) => s.cost <= world.budget))
    throw new BadRequestException("Invalid catalogue: no station has cost within budget");
  const hypothesisIds = new Set<string>();
  for (const h of world.hypotheses) {
    if (!h || typeof h.id !== "string" || !h.id.trim())
      throw new BadRequestException("Invalid catalogue: hypothesis id must be non-empty");
    if (hypothesisIds.has(h.id))
      throw new BadRequestException(`Invalid catalogue: duplicate hypothesis id "${h.id}"`);
    hypothesisIds.add(h.id);
    for (const field of ["centre", "radius", "weight"] as const)
      if (!finite(h[field]))
        throw new BadRequestException(`Invalid catalogue: hypothesis "${h.id}" field ${field} must be finite`);
    if (h.radius <= 0)
      throw new BadRequestException(`Invalid catalogue: hypothesis "${h.id}" field radius must be positive`);
    if (h.weight <= 0)
      throw new BadRequestException(`Invalid catalogue: hypothesis "${h.id}" field weight must be positive`);
  }
  return world;
}
export const sky: Sky = validateSky(read("sky"));
export const model = read("model");
export const catalogueHash = createHash("sha256")
  .update(JSON.stringify(canonicalize(sky)))
  .digest("hex");
export const modelMetadata = {
  version: model.version ?? "legacy",
  features: model.features ?? ["bias", "cloud", "humidity", "wind"],
  divisors: model.divisors ?? [1, 100, 100, 25],
  split: model.split ?? { fit: "nights 1-90", test: "nights 91-120" },
  seed: model.seed ?? null,
  brier: model.brier,
  trainingRows: model.trainingRows,
};
export function probability(s: Station) {
  const divisors: number[] = model.divisors ?? [1, 100, 100, 25];
  const x = [1, s.cloud / divisors[1], s.humidity / divisors[2], s.wind / divisors[3]];
  const z = x.reduce((a, b, i) => a + b * model.w[i], 0);
  return 1 / (1 + Math.exp(-z));
}
export function chord(s: Station, h: Body, v: number) {
  const d = Math.abs(s.y - h.centre);
  if (d >= h.radius) return null;
  const square = h.radius ** 2 - d ** 2;
  const half = Math.sqrt(square);
  return {
    start: Math.round((1000 * (s.x - half)) / v),
    end: Math.round((1000 * (s.x + half)) / v),
    durationMs: (2000 * half) / v,
  };
}
export function evaluate(world: Sky, ids: string[]) {
  const sites = world.stations.filter((s) => ids.includes(s.id));
  const cost = sites.reduce((n, s) => n + s.cost, 0);
  if (
    !sites.length ||
    new Set(ids).size !== ids.length ||
    sites.length !== ids.length ||
    cost > world.budget ||
    sites.length > world.limit
  )
    throw new BadRequestException("Invalid deployment");
  const total = world.hypotheses.reduce((n, h) => n + h.weight, 0);
  let score = 0;
  const pairs = [];
  for (const a of world.hypotheses)
    for (const b of world.hypotheses) {
      if (a.id >= b.id) continue;
      const distinguishing = sites.filter(
        (s) => !!chord(s, a, world.speed) !== !!chord(s, b, world.speed),
      );
      const zoneMax = new Map<string, number>();
      for (const s of distinguishing)
        zoneMax.set(s.zone, Math.max(zoneMax.get(s.zone) ?? 0, probability(s)));
      const p = 1 - [...zoneMax.values()].reduce((m, q) => m * (1 - q), 1);
      const gain = (p * a.weight * b.weight) / (total * total);
      pairs.push({
        left: a.id,
        right: b.id,
        sites: distinguishing.map((s) => s.id),
        gain,
      });
      score += gain;
    }
  return { sites: sites.map((s) => s.id), cost, score, pairs };
}
export function search(world: Sky, excluded: string[] = []) {
  const denied = new Set(excluded.map((id) => id.trim()).filter(Boolean));
  const pool = world.stations.filter((s) => !denied.has(s.id));
  let best: ReturnType<typeof evaluate> | undefined;
  let examined = 0;
  function visit(from: number, ids: string[], cost: number) {
    if (ids.length) {
      const p = evaluate(world, ids);
      examined++;
      const sorted = [...p.sites].sort(asciiCompare);
      const tie = (x: ReturnType<typeof evaluate>) =>
        Math.abs(x.score - (p.score)) < 1e-9;
      if (
        !best ||
        p.score > best.score + 1e-9 ||
        (tie(best) && p.cost < best.cost) ||
        (tie(best) && p.cost === best.cost && p.sites.length < best.sites.length) ||
        (tie(best) && p.cost === best.cost && p.sites.length === best.sites.length &&
          sorted.join("\u0000") < [...best.sites].sort(asciiCompare).join("\u0000"))
      )
        best = { ...p, sites: sorted };
    }
    if (ids.length === world.limit) return;
    for (let i = from; i < pool.length; i++) {
      const s = pool[i];
      if (s.cost + cost <= world.budget)
        visit(i + 1, [...ids, s.id], s.cost + cost);
    }
  }
  visit(0, [], 0);
  if (!best) {
    if (denied.size)
      throw new BadRequestException("No feasible deployment remains after exclusions");
    throw new BadRequestException("No feasible deployment");
  }
  return { ...best, examined };
}
export function infer(world: Sky, reports: Report[]) {
  if (!reports.length) {
    const total = world.hypotheses.reduce((n, h) => n + h.weight, 0);
    return world.hypotheses
      .map((h) => ({ ...h, p: h.weight / total, value: h.weight, factors: [] }))
      .sort((a, b) => b.p - a.p || asciiCompare(a.id, b.id));
  }
  const rows = world.hypotheses.map((h) => {
    let logValue = Math.log(h.weight);
    const factors = reports.map((r) => {
      const station = world.stations.find((s) => s.id === r.station)!;
      const prediction = chord(station, h, world.speed);
      let likelihood = 1;
      let logLikelihood = 0;
      if (r.kind === "HIT" && prediction) {
        const a = r.start! - station.clock - prediction.start,
          b = r.end! - station.clock - prediction.end;
        logLikelihood =
          Math.log(0.98) - (a * a + b * b) / (2 * 200 * 200);
        likelihood = 0.98 * Math.exp(-(a * a + b * b) / (2 * 200 * 200));
      } else if (r.kind === "HIT") likelihood = 0.02;
      else if (r.kind === "MISS") likelihood = prediction ? 0.02 : 0.98;
      if (!(r.kind === "HIT" && prediction)) logLikelihood = Math.log(likelihood);
      logValue += logLikelihood;
      return { station: r.station, likelihood, logLikelihood };
    });
    return { ...h, logValue, factors };
  });
  const max = Math.max(...rows.map((h) => h.logValue));
  const scaled = rows.map((h) => ({ ...h, value: Math.exp(h.logValue - max) }));
  const sum = scaled.reduce((a, h) => a + h.value, 0);
  return scaled
    .map(({ logValue, value, ...h }) => ({ ...h, p: value / sum }))
    .sort((a, b) => b.p - a.p || asciiCompare(a.id, b.id));
}
