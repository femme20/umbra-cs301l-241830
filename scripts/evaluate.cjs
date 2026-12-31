const rows = require("../data/nights.json");
const model = require("../data/model.json");
const report = require("../evidence/model_evaluation.json");
const { probability } = require("../dist/sky");
const test = rows.filter((row) => row.night >= 91);
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const runtimeBrier = mean(test.map((row) => {
  const p = probability(row);
  return (p - row.usable) ** 2;
}));
const savedBrier = report.models["logit-1"].finalTest.brier;
if (test.length !== 360 || model.trainingRows !== 1080)
  throw new Error("Unexpected final chronological split size");
if (Math.abs(runtimeBrier - savedBrier) > 1e-12 || Math.abs(runtimeBrier - model.brier) > 1e-12)
  throw new Error(`Runtime/report mismatch: runtime=${runtimeBrier}, report=${savedBrier}, model=${model.brier}`);
const output = {
  verified: true,
  rows: test.length,
  runtimeBrier,
  report: report.models,
  model: {
    version: model.version,
    features: model.features,
    divisors: model.divisors,
    split: model.split,
    seed: model.seed,
    trainingRows: model.trainingRows,
  },
};
console.log(JSON.stringify(output, null, 2));
