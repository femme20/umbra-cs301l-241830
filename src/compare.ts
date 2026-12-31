import { BadRequestException } from "@nestjs/common";
import { evaluate, probability, search, sky, infer, asciiCompare } from "./sky";
import { State } from "./night";
export function compare(exclude: string[], extra: number) {
  if (![0, 1].includes(extra))
    throw new BadRequestException("Invalid budget adjustment");
  const denied = new Set(exclude.map((id) => id.trim()).filter(Boolean));
  const world = { ...sky, budget: sky.budget + extra };
  let left = world.budget;
  const ids: string[] = [];
  for (const s of [...world.stations].sort(
    (a, b) => probability(b) - probability(a) || asciiCompare(a.id, b.id),
  )) {
    if (ids.length === world.limit) break;
    if (denied.has(s.id) || s.cost > left) continue;
    ids.push(s.id);
    left -= s.cost;
  }
  const optimum = search(world, [...denied]);
  const greedy = evaluate(world, ids);
  const thresholdIds: string[] = [];
  let thresholdCost = 0;
  for (const s of [...world.stations].sort(
    (a, b) => probability(b) - probability(a) || asciiCompare(a.id, b.id),
  )) {
    if (thresholdIds.length === world.limit) break;
    if (denied.has(s.id) || probability(s) <= 0.7 || thresholdCost + s.cost > world.budget)
      continue;
    thresholdIds.push(s.id);
    thresholdCost += s.cost;
  }
  const policy70 = thresholdIds.length
    ? evaluate(world, thresholdIds)
    : { sites: [], cost: 0, score: 0, pairs: [] };
  const undecided = (plan: { pairs: { left: string; right: string; sites: string[] }[] }) =>
    plan.pairs.filter((pair) => pair.sites.length === 0).map(({ left, right }) => `${left}/${right}`);
  return {
    budget: world.budget,
    optimum,
    greedy,
    unusedCredits: {
      optimum: world.budget - optimum.cost,
      greedy: world.budget - greedy.cost,
      policy70: world.budget - policy70.cost,
    },
    undistinguishedPairs: {
      optimum: undecided(optimum),
      greedy: undecided(greedy),
      policy70: undecided(policy70),
    },
    policy70: {
      threshold: 0.7,
      rule: "Forecast strictly greater than 70%; descending probability then ASCII id; accept if within budget and station limit",
      deployed: thresholdIds.length > 0,
      sites: policy70.sites,
      cost: policy70.cost,
      unusedCredits: world.budget - policy70.cost,
      score: policy70.score,
      undistinguishedPairs: undecided(policy70),
    },
    difference: optimum.score - greedy.score,
  };
}
export function review(s: State, omit?: string) {
  const reports = s.reports.filter((r) => r.station !== omit);
  const world = s.catalogue ?? sky;
  const ranking = infer(world, reports);
  const clear = reports.filter((r) => r.kind !== "CLOUD").length;
  const sumP = ranking.reduce((sum, h) => sum + h.p, 0);
  const verdict = clear >= 2 && ranking[0].p >= 0.8 ? ranking[0].id : "Inconclusive";
  const correctedReadings = reports.map((r) => {
    const station = world.stations.find((s) => s.id === r.station);
    return {
      ...r,
      clock: station?.clock,
      correctedStart: r.start == null ? null : r.start - (station?.clock ?? 0),
      correctedEnd: r.end == null ? null : r.end - (station?.clock ?? 0),
    };
  });
  const narrative = verdict === "Inconclusive"
    ? `The available evidence does not meet the simulation support rule. ${clear} clear readings were available; the leading candidate has ${((ranking[0]?.p ?? 0) * 100).toFixed(2)}% posterior probability.`
    : `${verdict} is supported within the supplied candidate family by ${clear} clear readings and a ${(ranking[0].p * 100).toFixed(2)}% posterior probability.`;
  return {
    catalogueHash: s.catalogueHash,
    modelVersion: s.modelVersion,
    ranking,
    clear,
    sumP,
    verdict,
    correctedReadings,
    narrative,
    pressStatement: `${narrative} This is support only among the modeled hypotheses; it is not a direct physical measurement of asteroid diameter.`,
  };
}
