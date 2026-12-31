const fs = require("node:fs");
const { performance } = require("node:perf_hooks");
const sky = require("../data/sky.json");
const model = require("../data/model.json");
const meridian = require("../data/meridian.json");
const tolerance = 1e-9;
const ascii = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function chord(station, body, speed) {
  const d = Math.abs(station.y - body.centre);
  if (d >= body.radius) return null;
  const half = Math.sqrt(body.radius ** 2 - d ** 2);
  return {
    start: Math.round(1000 * (station.x - half) / speed),
    end: Math.round(1000 * (station.x + half) / speed),
    durationMs: 2000 * half / speed,
  };
}
function probability(station) {
  const x = [1, station.cloud / 100, station.humidity / 100, station.wind / 25];
  const z = x.reduce((sum, value, i) => sum + value * model.w[i], 0);
  return 1 / (1 + Math.exp(-z));
}
function planScore(world, ids, forecast = probability) {
  const selected = ids.map((id) => world.stations.find((station) => station.id === id));
  const total = world.hypotheses.reduce((sum, h) => sum + h.weight, 0);
  const pairs = [];
  let score = 0;
  for (let i = 0; i < world.hypotheses.length; i++)
    for (let j = i + 1; j < world.hypotheses.length; j++) {
      const a = world.hypotheses[i], b = world.hypotheses[j];
      const distinguishing = selected.filter((s) => Boolean(chord(s, a, world.speed)) !== Boolean(chord(s, b, world.speed)));
      const zones = new Map();
      for (const station of distinguishing)
        zones.set(station.zone, Math.max(zones.get(station.zone) || 0, forecast(station)));
      const p = 1 - [...zones.values()].reduce((acc, q) => acc * (1 - q), 1);
      const gain = p * a.weight * b.weight / total ** 2;
      pairs.push({ left: a.id, right: b.id, distinguishing: distinguishing.map((s) => s.id), p, gain });
      score += gain;
    }
  return { sites: [...ids].sort(ascii), cost: selected.reduce((sum, s) => sum + s.cost, 0), score, pairs };
}
function enumerate(world) {
  let best;
  let examined = 0;
  const feasible = [];
  const stations = [...world.stations].sort((a, b) => ascii(a.id, b.id));
  function visit(index, chosen, cost) {
    if (chosen.length) {
      examined++;
      const item = planScore(world, chosen);
      feasible.push(item);
      const tied = best && Math.abs(item.score - best.score) <= tolerance;
      const better = !best || item.score > best.score + tolerance || Boolean(
        tied && (
          item.cost < best.cost ||
          (item.cost === best.cost && (
            item.sites.length < best.sites.length ||
            (item.sites.length === best.sites.length &&
              ascii(item.sites.join("\0"), best.sites.join("\0")) < 0)
          ))
        ),
      );
      if (better)
        best = item;
    }
    if (chosen.length >= world.limit) return;
    for (let i = index; i < stations.length; i++) {
      const station = stations[i];
      if (cost + station.cost > world.budget) continue;
      visit(i + 1, [...chosen, station.id], cost + station.cost);
    }
  }
  visit(0, [], 0);
  return { best, examined, feasible };
}
function posterior(world, reports) {
  const logs = world.hypotheses.map((body) => {
    let value = Math.log(body.weight);
    for (const report of reports) {
      if (report.kind === "CLOUD") continue;
      const station = world.stations.find((s) => s.id === report.station);
      const prediction = chord(station, body, world.speed);
      if (report.kind === "MISS") value += Math.log(prediction ? 0.02 : 0.98);
      else if (!prediction) value += Math.log(0.02);
      else {
        const a = report.start - station.clock - prediction.start;
        const b = report.end - station.clock - prediction.end;
        value += Math.log(0.98) - (a * a + b * b) / (2 * 200 * 200);
      }
    }
    return { ...body, logValue: value };
  });
  const max = Math.max(...logs.map((row) => row.logValue));
  const sum = logs.reduce((acc, row) => acc + Math.exp(row.logValue - max), 0);
  return logs.map(({ logValue, ...row }) => ({ ...row, p: Math.exp(logValue - max) / sum }))
    .sort((a, b) => b.p - a.p || ascii(a.id, b.id));
}
function assertPosterior(rows, label) {
  const sum = rows.reduce((acc, row) => acc + row.p, 0);
  if (!Number.isFinite(sum) || Math.abs(sum - 1) > 1e-6)
    throw new Error(`${label}: posterior sum ${sum}`);
  return sum;
}
const central = chord({ x: 0, y: 0 }, { centre: 0, radius: 4 }, 8);
const tangent = chord({ x: 0, y: 4 }, { centre: 0, radius: 4 }, 8);
if (central.start !== -500 || central.end !== 500 || central.durationMs !== 1000 || tangent !== null)
  throw new Error("Independent contact geometry fixture failed");

const actualSearch = enumerate(sky);
const actualPlanEvidence = {
  feasibleCombinationsExamined: actualSearch.examined,
  optimum: actualSearch.best,
  scoreTolerance: tolerance,
};

const maximumWorld = {
  speed: 8,
  budget: 18,
  limit: 6,
  stations: Array.from({ length: 18 }, (_, i) => ({
    id: `S${String(i + 1).padStart(2, "0")}`,
    x: (i % 7) - 3,
    y: -17 + 2 * i,
    zone: `Z${i % 4}`,
    cost: 1,
    clock: 0,
    cloud: (i * 13) % 100,
    humidity: (i * 17) % 101,
    wind: i % 23,
  })),
  hypotheses: Array.from({ length: 10 }, (_, i) => ({
    id: `H${i + 1}`,
    centre: -10 + 2 * i,
    radius: 5 + (i % 4),
    weight: 1 + (i % 5),
  })),
};
const benchmarkStart = performance.now();
const maximumSearch = enumerate(maximumWorld);
const benchmarkMs = performance.now() - benchmarkStart;
const expectedCount = [1, 2, 3, 4, 5, 6].reduce((sum, k) => {
  let choose = 1;
  for (let i = 1; i <= k; i++) choose = choose * (18 - i + 1) / i;
  return sum + choose;
}, 0);
if (maximumSearch.examined !== expectedCount)
  throw new Error(`Max-scale enumeration count mismatch: ${maximumSearch.examined}/${expectedCount}`);

let state = { phase: "Draft", version: 0, sites: [], reports: [] };
const versions = [];
for (const command of meridian) {
  if (command.action === "plan") {
    if (state.phase !== "Draft") throw new Error("Plan outside Draft");
    planScore(sky, command.sites);
    state.sites = [...command.sites];
  } else if (command.action === "lock") {
    if (state.phase !== "Draft" || !state.sites.length) throw new Error("Invalid lock");
    state.phase = "Live";
  } else if (command.action === "report") {
    if (state.phase !== "Live" || !state.sites.includes(command.station)) throw new Error("Invalid report station");
    const previous = state.reports.find((r) => r.station === command.station);
    if (command.revision !== (previous ? previous.revision + 1 : 1)) throw new Error("Revision is not exact");
    if (command.kind === "HIT" && !(command.end > command.start)) throw new Error("HIT contacts are not strictly ordered");
    state.reports = state.reports.filter((r) => r.station !== command.station);
    state.reports.push({
      station: command.station,
      kind: command.kind,
      revision: command.revision,
      ...(command.kind === "HIT" ? { start: command.start, end: command.end } : {}),
    });
  } else if (command.action === "seal") {
    if (state.phase !== "Live" || state.reports.length !== state.sites.length) throw new Error("Invalid seal");
    state.phase = "Sealed";
  }
  state.version++;
  const ranking = posterior(sky, state.reports);
  assertPosterior(ranking, `Meridian v${state.version}`);
  versions.push({ version: state.version, phase: state.phase, sites: [...state.sites], reports: structuredClone(state.reports), ranking });
}
if (versions.length !== 9) throw new Error(`Expected Meridian v1-v9, found ${versions.length}`);
const v4 = versions[3], v9 = versions[8];
const finalReports = v9.reports;
const leaveOneOut = finalReports.map((report) => {
  const ranking = posterior(sky, finalReports.filter((item) => item.station !== report.station));
  return { removedStation: report.station, top: ranking[0].id, topProbability: ranking[0].p, ranking };
});
const allCloud = posterior(sky, finalReports.map((report) => ({ station: report.station, kind: "CLOUD" })));
assertPosterior(allCloud, "All CLOUD");
const deployed = sky.stations.filter((station) => v9.sites.includes(station.id));
const twinWorld = { ...sky, hypotheses: [sky.hypotheses[1], { ...sky.hypotheses[1], id: "H2-copy", weight: 7 }] };
const signatures = twinWorld.hypotheses.map((h) => deployed.map((station) => chord(station, h, sky.speed)));
if (JSON.stringify(signatures[0]) !== JSON.stringify(signatures[1]))
  throw new Error("Identical prediction fixture did not produce identical disks");
const twinPosterior = posterior(twinWorld, finalReports);
const expectedRatio = twinWorld.hypotheses[0].weight / twinWorld.hypotheses[1].weight;
const observedRatio = twinPosterior.find((h) => h.id === "H2").p / twinPosterior.find((h) => h.id === "H2-copy").p;
if (Math.abs(observedRatio - expectedRatio) > 1e-9)
  throw new Error("Identical predictions did not preserve the prior odds");

const result = {
  verification: "PASS",
  implementationIndependence: "This script uses a separate JavaScript math implementation and reads only JSON data; it does not import dist/sky.js or dist/night.js.",
  geometry: { central, tangent },
  catalogueEnumeration: actualPlanEvidence,
  maximumScaleBenchmark: {
    stations: 18,
    hypotheses: 10,
    limit: 6,
    budget: 18,
    feasibleCombinationsExamined: maximumSearch.examined,
    optimum: maximumSearch.best,
    runtimeMs: benchmarkMs,
    strategy: "Exhaustive enumeration with only safe pruning: stop at the station limit and skip partial selections that already exceed budget. No score-bound pruning is used; every feasible combination is scored exactly once.",
  },
  meridian: {
    versions: versions.map(({ version, phase }) => ({ version, phase })),
    v4: { reports: v4.reports, ranking: v4.ranking },
    v9: { phase: v9.phase, reports: v9.reports, ranking: v9.ranking },
    v4ToV9TopChange: { v4: v4.ranking[0], v9: v9.ranking[0] },
    leaveOneOut,
    allCloud: { ranking: allCloud, interpretation: "CLOUD contributes likelihood 1; the distribution therefore returns to the catalogue priors." },
    identicalPredictionDisks: { signaturesEqual: true, posterior: twinPosterior, priorOdds: expectedRatio, posteriorOdds: observedRatio },
  },
  tolerances: { posteriorSumAbsolute: 1e-6, scoreAbsolute: tolerance },
};
fs.mkdirSync("evidence", { recursive: true });
fs.writeFileSync("evidence/independent_check.json", JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
