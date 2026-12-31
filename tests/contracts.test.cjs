const test = require("node:test");
const assert = require("node:assert/strict");
const {
  sky,
  model,
  probability,
  chord,
  evaluate,
  search,
  infer,
  validateSky,
  catalogueHash,
} = require("../dist/sky");
const { opening, decide } = require("../dist/night");
const { compare, review } = require("../dist/compare");
const clone = (value) => structuredClone(value);
const command = (action, data = {}, version = 0) => ({
  key: "case-key",
  version,
  action,
  ...data,
});
const requestError = (fn, status) => {
  assert.throws(fn, (error) => {
    assert.equal(error.getStatus?.(), status);
    return true;
  });
};

test("central contact fixture gives exact one-second interval", () => {
  assert.deepEqual(chord({ x: 0, y: 0 }, { centre: 0, radius: 4 }, 8), {
    start: -500,
    end: 500,
    durationMs: 1000,
  });
});
test("tangent contact is a miss before rounding", () => {
  assert.equal(chord({ x: 0, y: 4 }, { centre: 0, radius: 4 }, 8), null);
});
test("outside contact is a miss", () => {
  assert.equal(chord({ x: 0, y: 4.01 }, { centre: 0, radius: 4 }, 8), null);
});
test("small positive chord retains unrounded duration", () => {
  const result = chord({ x: 0, y: 3.999 }, { centre: 0, radius: 4 }, 8);
  assert.ok(result.durationMs > 0);
  assert.ok(Number.isInteger(result.start) && Number.isInteger(result.end));
});
test("model exposes versioned wind divisor 25", () => {
  assert.equal(model.version, "logit-1");
  assert.equal(model.divisors[3], 25);
});
test("forecast probabilities remain inside unit interval", () => {
  for (const station of sky.stations) assert.ok(probability(station) > 0 && probability(station) < 1);
});
test("catalogue fingerprint is a stable SHA-256 string", () => {
  assert.match(catalogueHash, /^[a-f0-9]{64}$/);
});
test("valid reference catalogue passes full validation", () => {
  assert.equal(validateSky(clone(sky)).stations.length, 12);
});
test("catalogue rejects blank station zone by exact station name", () => {
  const world = clone(sky);
  world.stations[0].zone = "  ";
  assert.throws(() => validateSky(world), /Astore.*zone/);
});
test("catalogue rejects cloud above 100", () => {
  const world = clone(sky);
  world.stations[0].cloud = 101;
  assert.throws(() => validateSky(world), /Astore.*cloud/);
});
test("catalogue rejects negative humidity", () => {
  const world = clone(sky);
  world.stations[0].humidity = -1;
  assert.throws(() => validateSky(world), /Astore.*humidity/);
});
test("catalogue rejects negative wind", () => {
  const world = clone(sky);
  world.stations[0].wind = -0.1;
  assert.throws(() => validateSky(world), /Astore.*wind/);
});
test("catalogue rejects catalogue without affordable station", () => {
  const world = clone(sky);
  world.stations.forEach((station) => (station.cost = 20));
  assert.throws(() => validateSky(world), /no station has cost within budget/);
});
test("catalogue rejects duplicate station identifier", () => {
  const world = clone(sky);
  world.stations[1].id = world.stations[0].id;
  assert.throws(() => validateSky(world), /duplicate station id/);
});
test("catalogue rejects non-finite hypothesis radius", () => {
  const world = clone(sky);
  world.hypotheses[0].radius = Infinity;
  assert.throws(() => validateSky(world), /H1.*radius.*finite/);
});
test("deployment rejects repeated station", () => {
  requestError(() => evaluate(sky, ["Astore", "Astore"]), 400);
});
test("deployment rejects unknown station", () => {
  requestError(() => evaluate(sky, ["missing"]), 400);
});
test("deployment rejects empty station list", () => {
  requestError(() => evaluate(sky, []), 400);
});
test("deployment rejects plan above budget", () => {
  requestError(() => evaluate(sky, ["Eagle", "Haro", "Indus", "Astore"]), 400);
});
test("search ignores blank exclusions", () => {
  assert.deepEqual(search(sky, ["", "  "]).sites, search(sky).sites);
});
test("search reports exclusions that remove every feasible plan", () => {
  requestError(() => search(sky, sky.stations.map((station) => station.id)), 400);
});
test("search result obeys costs, station limit and ASCII order", () => {
  const result = search(sky);
  assert.ok(result.cost <= sky.budget);
  assert.ok(result.sites.length <= sky.limit);
  assert.deepEqual(result.sites, [...result.sites].sort((a, b) => a < b ? -1 : a > b ? 1 : 0));
});
test("initial posterior equals normalized catalogue priors", () => {
  const rows = infer(sky, []);
  assert.ok(Math.abs(rows.reduce((sum, row) => sum + row.p, 0) - 1) < 1e-12);
  assert.equal(rows[0].p, 0.22);
});
test("CLOUD observation preserves the prior distribution", () => {
  const before = infer(sky, []);
  const after = infer(sky, [{ station: "Gul", kind: "CLOUD", revision: 1 }]);
  for (let i = 0; i < before.length; i++) assert.ok(Math.abs(after[i].p - before[i].p) < 1e-12);
});
test("large residual underflow leaves finite normalized posterior", () => {
  const rows = infer(sky, [{ station: "Gul", kind: "HIT", start: -60000, end: 60000, revision: 1 }]);
  assert.ok(rows.every((row) => Number.isFinite(row.p)));
  assert.ok(Math.abs(rows.reduce((sum, row) => sum + row.p, 0) - 1) < 1e-6);
});
test("MISS evidence yields normalized finite posterior", () => {
  const rows = infer(sky, [{ station: "Bannu", kind: "MISS", revision: 1 }]);
  assert.ok(rows.every((row) => Number.isFinite(row.p)));
  assert.ok(Math.abs(rows.reduce((sum, row) => sum + row.p, 0) - 1) < 1e-6);
});
test("search excludes named stations", () => {
  const result = search(sky, ["Astore"]);
  assert.ok(!result.sites.includes("Astore"));
});
test("comparison includes optimum, greedy, and 70-percent policy", () => {
  const result = compare([], 0);
  assert.ok(result.optimum && result.greedy && result.policy70);
  assert.ok(result.unusedCredits.optimum >= 0);
});
test("comparison rejects extra budget outside zero or one", () => {
  requestError(() => compare([], 2), 400);
});
test("opening campaign begins in Draft at version zero", () => {
  const state = opening();
  assert.equal(state.phase, "Draft");
  assert.equal(state.version, 0);
  assert.equal(state.catalogueHash.length, 64);
});
test("director saves a valid plan and advances exactly once", () => {
  const state = decide(opening(), command("plan", { sites: ["Bannu", "Dadu"] }), "director");
  assert.equal(state.version, 1);
  assert.equal(state.phase, "Draft");
});
test("observer cannot save a plan", () => {
  requestError(() => decide(opening(), command("plan", { sites: ["Dadu"] }), "observer"), 403);
});
test("director locks saved plan and phase becomes Live", () => {
  const planned = decide(opening(), command("plan", { sites: ["Bannu", "Dadu"] }), "director");
  const locked = decide(planned, command("lock", {}, planned.version), "director");
  assert.equal(locked.phase, "Live");
});
test("stale campaign version is rejected with conflict", () => {
  requestError(() => decide(opening(), command("plan", { sites: ["Dadu"] }, 1), "director"), 409);
});
test("HIT requires strictly increasing contact times", () => {
  let state = decide(opening(), command("plan", { sites: ["Dadu"] }), "director");
  state = decide(state, command("lock", {}, state.version), "director");
  requestError(() => decide(state, command("report", { station: "Dadu", kind: "HIT", revision: 1, start: 5, end: 5 }, state.version), "observer"), 400);
});
test("wrong revision produces conflict", () => {
  let state = decide(opening(), command("plan", { sites: ["Dadu"] }), "director");
  state = decide(state, command("lock", {}, state.version), "director");
  requestError(() => decide(state, command("report", { station: "Dadu", kind: "MISS", revision: 2 }, state.version), "observer"), 409);
});
test("report with start and end on CLOUD is rejected", () => {
  let state = decide(opening(), command("plan", { sites: ["Dadu"] }), "director");
  state = decide(state, command("lock", {}, state.version), "director");
  requestError(() => decide(state, command("report", { station: "Dadu", kind: "CLOUD", revision: 1, start: 1, end: 2 }, state.version), "observer"), 400);
});
test("report for station outside locked deployment is rejected", () => {
  let state = decide(opening(), command("plan", { sites: ["Dadu"] }), "director");
  state = decide(state, command("lock", {}, state.version), "director");
  requestError(() => decide(state, command("report", { station: "Gul", kind: "MISS", revision: 1 }, state.version), "observer"), 400);
});
test("plan action rejects disallowed report fields", () => {
  requestError(() => decide(opening(), command("plan", { sites: ["Dadu"], station: "Dadu" }), "director"), 400);
});
test("lock action rejects an unexpected sites payload", () => {
  const planned = decide(opening(), command("plan", { sites: ["Dadu"] }), "director");
  requestError(() => decide(planned, command("lock", { sites: ["Dadu"] }, planned.version), "director"), 400);
});
test("seal is rejected until every deployed site reports", () => {
  let state = decide(opening(), command("plan", { sites: ["Bannu", "Dadu"] }), "director");
  state = decide(state, command("lock", {}, state.version), "director");
  requestError(() => decide(state, command("seal", {}, state.version), "director"), 409);
});
test("fully reported campaign seals immutably", () => {
  let state = decide(opening(), command("plan", { sites: ["Dadu"] }), "director");
  state = decide(state, command("lock", {}, state.version), "director");
  state = decide(state, command("report", { station: "Dadu", kind: "MISS", revision: 1 }, state.version), "observer");
  state = decide(state, command("seal", {}, state.version), "director");
  assert.equal(state.phase, "Sealed");
  requestError(() => decide(state, command("seal", {}, state.version), "director"), 409);
});
test("campaign snapshot keeps original model and forecast pins", () => {
  const state = opening();
  assert.equal(state.modelVersion, model.version);
  assert.ok(state.forecasts.Dadu > 0 && state.forecasts.Dadu < 1);
});
test("review includes readable narrative and normalized sum", () => {
  const result = review(opening());
  assert.equal(result.sumP, 1);
  assert.equal(typeof result.narrative, "string");
  assert.match(result.pressStatement, /not a direct physical measurement/);
});
