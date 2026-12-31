const fs = require("node:fs");
const path = require("node:path");
const rows = require("../data/nights.json");
const sky = require("../data/sky.json");
const zones = [...new Set(sky.stations.map((station) => station.zone))].sort();
const stations = [...new Set(rows.map((row) => row.id))].sort();
const feature = (s) => [1, s.cloud / 100, s.humidity / 100, s.wind / 25];
const mean = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const logistic = (weights) => (s) => {
  const z = feature(s).reduce((sum, value, i) => sum + value * weights[i], 0);
  return 1 / (1 + Math.exp(-z));
};
function fitLogistic(training) {
  const w = [0, 0, 0, 0];
  const predict = logistic(w);
  for (let epoch = 0; epoch < 160; epoch++)
    for (const row of training) {
      const delta = row.usable - predict(row);
      feature(row).forEach((value, i) => (w[i] += 0.025 * value * delta));
    }
  return w;
}
function empirical(training) {
  const bins = Array.from({ length: 5 }, () => []);
  for (const row of training)
    bins[Math.min(4, Math.floor(row.cloud / 20))].push(row.usable);
  return bins.map((bin) => mean(bin) ?? mean(training.map((row) => row.usable)));
}
function cloudPredictor(table) {
  return (row) => table[Math.min(4, Math.floor(row.cloud / 20))];
}
function summarize(dataset, predict) {
  const values = dataset.map((row) => ({ p: predict(row), y: row.usable, row }));
  const bands = Array.from({ length: 5 }, (_, i) => {
    const lower = i / 5;
    const upper = (i + 1) / 5;
    const members = values.filter(({ p }) => p >= lower && (i === 4 ? p <= 1 : p < upper));
    return {
      interval: i === 4 ? `[${lower.toFixed(1)}, ${upper.toFixed(1)}]` : `[${lower.toFixed(1)}, ${upper.toFixed(1)})`,
      n: members.length,
      empty: members.length === 0,
      meanPredicted: mean(members.map((item) => item.p)),
      observedFraction: mean(members.map((item) => item.y)),
    };
  });
  const grouped = (keyValues) => Object.fromEntries(keyValues.map(([key, group]) => [key, {
    n: group.length,
    brier: mean(group.map(({ p, y }) => (p - y) ** 2)),
    observedFraction: mean(group.map(({ y }) => y)),
    meanPredicted: mean(group.map(({ p }) => p)),
  }]));
  const byZone = grouped(zones.map((zone) => [zone, values.filter(({ row }) => sky.stations.find((s) => s.id === row.id)?.zone === zone)]));
  const byStation = grouped(stations.map((id) => [id, values.filter(({ row }) => row.id === id)]));
  return {
    n: values.length,
    brier: mean(values.map(({ p, y }) => (p - y) ** 2)),
    observedUsableFraction: mean(values.map(({ y }) => y)),
    bands,
    byZone,
    byStation,
  };
}
function plan(world, predict, thresholdOnly = false) {
  let best;
  let examined = 0;
  const stations = [...world.stations].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  function score(ids) {
    const selected = ids.map((id) => world.stations.find((s) => s.id === id));
    let value = 0;
    const pairs = [];
    for (let i = 0; i < world.hypotheses.length; i++)
      for (let j = i + 1; j < world.hypotheses.length; j++) {
        const a = world.hypotheses[i], b = world.hypotheses[j];
        const byZone = new Map();
        for (const station of selected) {
          const hitA = Math.abs(station.y - a.centre) < a.radius;
          const hitB = Math.abs(station.y - b.centre) < b.radius;
          if (hitA !== hitB) byZone.set(station.zone, Math.max(byZone.get(station.zone) || 0, predict(station)));
        }
        const distinguish = 1 - [...byZone.values()].reduce((acc, q) => acc * (1 - q), 1);
        const gain = distinguish * a.weight * b.weight / world.hypotheses.reduce((sum, h) => sum + h.weight, 0) ** 2;
        value += gain;
        pairs.push({ pair: `${a.id}/${b.id}`, distinguishing: [...byZone.keys()], probability: distinguish, gain });
      }
    const cost = selected.reduce((sum, s) => sum + s.cost, 0);
    return { sites: ids, cost, score: value, pairs };
  }
  function visit(index, chosen, cost) {
    if (chosen.length && (!thresholdOnly || chosen.every((id) => predict(world.stations.find((s) => s.id === id)) > 0.7))) {
      examined++;
      const item = score(chosen);
      const current = best;
      const seq = chosen.join("\0");
      if (!current || item.score > current.score + 1e-9 ||
          (Math.abs(item.score - current.score) <= 1e-9 && (item.cost < current.cost ||
          (item.cost === current.cost && (chosen.length < current.sites.length ||
          (chosen.length === current.sites.length && seq < current.sites.join("\0"))))))) best = item;
    }
    if (chosen.length >= world.limit) return;
    for (let i = index; i < stations.length; i++) {
      const station = stations[i];
      if (cost + station.cost > world.budget) continue;
      visit(i + 1, [...chosen, station.id], cost + station.cost);
    }
  }
  visit(0, [], 0);
  if (thresholdOnly) {
    const ids = stations.filter((s) => predict(s) > 0.7).sort((a, b) => predict(b) - predict(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const selected = [];
    let cost = 0;
    for (const station of ids) if (selected.length < world.limit && cost + station.cost <= world.budget) {
      selected.push(station.id);
      cost += station.cost;
    }
    return selected.length ? score(selected) : { sites: [], cost: 0, score: 0, pairs: [] };
  }
  return { ...best, examined };
}

const fit = rows.filter((row) => row.night <= 75);
const dev = rows.filter((row) => row.night >= 76 && row.night <= 90);
const finalFit = rows.filter((row) => row.night <= 90);
const finalTest = rows.filter((row) => row.night >= 91);
const fitRate = mean(fit.map((row) => row.usable));
const finalRate = mean(finalFit.map((row) => row.usable));
const devWeights = fitLogistic(fit);
const finalWeights = fitLogistic(finalFit);
const devCloud = empirical(fit);
const finalCloud = empirical(finalFit);
const modelDefinitions = {
  constant: { dev: () => fitRate, test: () => finalRate },
  "logit-1": { dev: logistic(devWeights), test: logistic(finalWeights) },
  "cloud-table-5": { dev: cloudPredictor(devCloud), test: cloudPredictor(finalCloud) },
};
const evaluation = {
  methodology: {
    devSplit: "Fit nights 1-75 (900 rows); development nights 76-90 (180 rows)",
    finalSplit: "Final fit nights 1-90 (1,080 rows); untouched final test nights 91-120 (360 rows)",
    logistic: "Batch-order online gradient updates over rows in archive order; 160 epochs; learning rate 0.025; features [1, cloud/100, humidity/100, wind/25]",
    cloudTable: "Five equal-width cloud-cover bins [0,20), [20,40), [40,60), [60,80), [80,100]; each prediction is the fit-split usable fraction in that bin; empty fit bin falls back to fit-split mean",
    brier: "Arithmetic mean of (forecast - usable)^2; lower is better",
  },
  models: {},
  planning: {},
  modelRecord: {
    population: `120 synthetic nights across ${stations.length} named synthetic stations; archive labels represent usable optical readings, not occultation outcomes`,
    origin: "scripts/generate.cjs, seed 301; the synthetic logit receives a -0.4 shift after night 90",
    limits: "Out-of-simulation use is unjustified: the archive is synthetic, small, generated from known covariates, and does not represent a calibrated real-world meteorological population.",
    sampleSizeNote: "Final-test station groups contain 30 rows each (for example Chitral n=30); zone groups contain 90 rows when three stations share each zone. Their estimates have substantial sampling variance.",
  },
};
for (const [name, predict] of Object.entries(modelDefinitions))
  evaluation.models[name] = { dev: summarize(dev, predict.dev), finalTest: summarize(finalTest, predict.test) };

const trainedModel = {
  version: "logit-1",
  features: ["bias", "cloud", "humidity", "wind"],
  divisors: [1, 100, 100, 25],
  split: { fit: "nights 1-90", test: "nights 91-120" },
  seed: 301,
  trainingCommand: "npm run train",
  w: finalWeights,
  brier: evaluation.models["logit-1"].finalTest.brier,
  trainingRows: finalFit.length,
};
fs.writeFileSync("data/model.json", JSON.stringify(trainedModel, null, 2) + "\n");
const constantPlan = plan(sky, () => finalRate);
const logitPredict = logistic(finalWeights);
const logitPlan = plan(sky, logitPredict);
const directorPolicy = plan(sky, logitPredict, true);
evaluation.planning = {
  constantForecast: { probability: finalRate, plan: constantPlan },
  logit1: { plan: logitPlan },
  policy70: { rule: "Forecast > 0.70, decreasing forecast then ASCII ID, accept while budget and limit permit", plan: directorPolicy },
  interpretation: "A lower archive Brier score is an average predictive improvement, not a guarantee of a different optimum: deployment depends on relative forecasts at stations that distinguish candidate pairs, costs, budget, station limit, and the shared-zone threshold assumption.",
};
fs.mkdirSync(path.join("evidence"), { recursive: true });
fs.writeFileSync("evidence/model_evaluation.json", JSON.stringify(evaluation, null, 2) + "\n");
console.log(JSON.stringify({ model: trainedModel, evaluation: "evidence/model_evaluation.json" }, null, 2));
