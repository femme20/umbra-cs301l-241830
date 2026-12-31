const fs = require("node:fs");
const same = require("../data/second_site_same.json");
const different = require("../data/second_site_diff.json");
const model = require("../data/model.json");
const features = (s) => [1, s.cloud / 100, s.humidity / 100, s.wind / 25];
const probability = (s) => {
  const z = features(s).reduce((sum, value, i) => sum + value * model.w[i], 0);
  return 1 / (1 + Math.exp(-z));
};
const ascii = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function score(world, ids) {
  const selected = ids.map((id) => world.stations.find((s) => s.id === id));
  const totalWeight = world.hypotheses.reduce((sum, h) => sum + h.weight, 0);
  const pairs = [];
  let value = 0;
  for (let i = 0; i < world.hypotheses.length; i++)
    for (let j = i + 1; j < world.hypotheses.length; j++) {
      const a = world.hypotheses[i], b = world.hypotheses[j];
      const distinguishing = selected.filter((s) =>
        (Math.abs(s.y - a.centre) < a.radius) !== (Math.abs(s.y - b.centre) < b.radius));
      const zoneMax = new Map();
      for (const station of distinguishing)
        zoneMax.set(station.zone, Math.max(zoneMax.get(station.zone) || 0, probability(station)));
      const pDistinguished = 1 - [...zoneMax.values()].reduce((acc, p) => acc * (1 - p), 1);
      const contribution = pDistinguished * a.weight * b.weight / totalWeight ** 2;
      pairs.push({
        pair: `${a.id}/${b.id}`,
        distinguishingStations: distinguishing.map((s) => s.id),
        zoneForecastMaxima: Object.fromEntries([...zoneMax.entries()].sort(([a], [b]) => ascii(a, b))),
        probabilityDistinguished: pDistinguished,
        contribution,
      });
      value += contribution;
    }
  return { sites: [...ids].sort(ascii), cost: selected.reduce((sum, s) => sum + s.cost, 0), score: value, pairs };
}
function plans(world) {
  const rows = [];
  function visit(from, ids, cost) {
    if (ids.length) rows.push(score(world, ids));
    if (ids.length >= world.limit) return;
    for (let i = from; i < world.stations.length; i++) {
      const station = world.stations[i];
      if (cost + station.cost <= world.budget) visit(i + 1, [...ids, station.id], cost + station.cost);
    }
  }
  visit(0, [], 0);
  return rows.sort((a, b) => a.sites.length - b.sites.length || ascii(a.sites.join("\0"), b.sites.join("\0")));
}
function best(rows) {
  let winner = rows[0];
  for (const candidate of rows.slice(1)) {
    const tied = Math.abs(candidate.score - winner.score) <= 1e-9;
    const better = candidate.score > winner.score + 1e-9 || Boolean(
      tied && (
        candidate.cost < winner.cost ||
        (candidate.cost === winner.cost && (
          candidate.sites.length < winner.sites.length ||
          (candidate.sites.length === winner.sites.length &&
            ascii(candidate.sites.join("\0"), winner.sites.join("\0")) < 0)
        ))
      ),
    );
    if (better)
      winner = candidate;
  }
  return winner;
}
const sameRows = plans(same);
const differentRows = plans(different);
const onlyZoneChange = same.stations.every((station, i) => {
  const other = different.stations[i];
  return Object.entries(station).every(([key, value]) => key === "zone" && station.id === "B" ? true : other[key] === value) &&
    Object.keys(station).every((key) => key === "zone" && station.id === "B" ? true : key in other);
});
if (!onlyZoneChange || same.stations[1].zone === different.stations[1].zone)
  throw new Error("The catalogues must differ only in station B's zone");
const result = {
  method: "Independent exhaustive combination enumeration; shared-uniform threshold per zone",
  modelVersion: model.version,
  forecastProbabilities: Object.fromEntries(same.stations.slice(0, 3).map((s) => [s.id, probability(s)])),
  sameZone: { stationBZone: same.stations[1].zone, feasiblePlanCount: sameRows.length, plans: sameRows, optimum: best(sameRows) },
  differentZone: { stationBZone: different.stations[1].zone, feasiblePlanCount: differentRows.length, plans: differentRows, optimum: best(differentRows) },
  decisionChanged: best(sameRows).sites.join(",") !== best(differentRows).sites.join(","),
  optimumScoreDelta: best(differentRows).score - best(sameRows).score,
  assumptionLimit: "The calculation compares only the stated within-zone shared-threshold assumption. It cannot establish real-site weather correlation, local cloud evolution, calibration error, or the causal effect of moving an instrument in an actual observing campaign.",
};
fs.mkdirSync("evidence", { recursive: true });
fs.writeFileSync("evidence/second_site_debate.json", JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
