const fs = require("node:fs");
const { opening, decide, view } = require("../dist/night");
const args = process.argv.slice(2);
const journalPath = args.shift();
if (!journalPath) throw Error("Usage: node scripts/replay.cjs JOURNAL.json [PUBLISHED_STATE.json] [--cut K] [--halfway OUTPUT.json]");
let publishedPath;
if (args[0] && !args[0].startsWith("--")) publishedPath = args.shift();
let cut;
let halfwayPath;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--cut") cut = Number(args[++i]);
  else if (args[i] === "--halfway") halfwayPath = args[++i];
  else throw Error(`Unknown option ${args[i]}`);
}
const input = JSON.parse(fs.readFileSync(journalPath, "utf8"));
const events = Array.isArray(input) ? input : input.events;
if (!Array.isArray(events)) throw Error("Journal must be an event array or an object with events");
const limit = cut ?? events.length;
if (!Number.isSafeInteger(limit) || limit < 0 || limit > events.length)
  throw Error("Unknown decision version");
const firstSnapshot = events[0]?.snapshot;
const openingState = input.opening || opening();
if (!input.opening && firstSnapshot?.catalogue) {
  openingState.catalogue = firstSnapshot.catalogue;
  openingState.catalogueHash = firstSnapshot.catalogueHash;
  openingState.modelVersion = firstSnapshot.modelVersion;
  openingState.modelInfo = firstSnapshot.modelInfo;
  openingState.forecasts = firstSnapshot.forecasts;
}
let state = structuredClone(openingState);
let earliestDivergence = null;
const floatDelta = (expected, actual) => {
  let max = 0;
  let mismatch = null;
  function walk(a, b, path) {
    if (typeof a === "number" && typeof b === "number") {
      max = Math.max(max, Math.abs(a - b));
      return;
    }
    if (a === b) return;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length && !mismatch) mismatch = { path, expected: a.length, actual: b.length };
      for (let i = 0; i < Math.min(a.length, b.length); i++) walk(a[i], b[i], `${path}[${i}]`);
      return;
    }
    if (a && b && typeof a === "object" && typeof b === "object") {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const key of [...keys].sort()) {
        if (!(key in a) || !(key in b)) {
          if (!mismatch) mismatch = { path: `${path}.${key}`, expected: a[key], actual: b[key] };
        } else walk(a[key], b[key], path ? `${path}.${key}` : key);
      }
      return;
    }
    if (!mismatch) mismatch = { path, expected: a, actual: b };
  }
  walk(expected, actual, "");
  return { maxFloatDelta: max, mismatch };
};
for (const event of events.slice(0, limit)) {
  const expectedVersion = state.version + 1;
  if (event.version !== undefined && event.version !== expectedVersion)
    throw Error(`Unexpected journal sequence: expected v${expectedVersion}, received v${event.version}`);
  const command = { ...event.command, version: event.command.version ?? state.version };
  state = decide(state, command, event.actor || (command.action === "report" ? "observer" : "director"));
  if (event.snapshot) {
    const diff = floatDelta(event.snapshot, state);
    if (diff.mismatch && !earliestDivergence)
      earliestDivergence = { version: expectedVersion, ...diff.mismatch };
  }
}
const finalState = state;
const published = publishedPath
  ? JSON.parse(fs.readFileSync(publishedPath, "utf8"))
  : input.publishedState;
let publishedComparison = null;
if (published) {
  const expected = published.state || published.data || published;
  const comparable = (({ phase, version, sites, reports, catalogueHash, modelVersion, catalogue, modelInfo, forecasts }) =>
    ({ phase, version, sites, reports, catalogueHash, modelVersion, catalogue, modelInfo, forecasts }))(expected);
  const replayComparable = (({ phase, version, sites, reports, catalogueHash, modelVersion, catalogue, modelInfo, forecasts }) =>
    ({ phase, version, sites, reports, catalogueHash, modelVersion, catalogue, modelInfo, forecasts }))(finalState);
  publishedComparison = floatDelta(comparable, replayComparable);
  if (publishedComparison.mismatch && !earliestDivergence)
    earliestDivergence = { version: finalState.version, ...publishedComparison.mismatch };
}
if (halfwayPath) {
  const halfway = {
    campaign: events[0]?.campaign || input.campaign,
    opening: openingState,
    events: events.slice(0, limit),
    publishedState: finalState,
  };
  fs.writeFileSync(halfwayPath, JSON.stringify(halfway, null, 2) + "\n");
}
const result = {
  campaign: events[0]?.campaign || input.campaign,
  replayedEvents: limit,
  version: finalState.version,
  phase: finalState.phase,
  sites: finalState.sites,
  reports: finalState.reports,
  catalogueHash: finalState.catalogueHash,
  modelVersion: finalState.modelVersion,
  posterior: view(finalState).posterior,
  comparison: publishedComparison
    ? { status: publishedComparison.mismatch || earliestDivergence ? "DIVERGENCE" : "MATCH", ...publishedComparison, earliestDivergence }
    : { status: "NO_PUBLISHED_STATE_SUPPLIED", earliestDivergence },
  halfwayPackage: halfwayPath || null,
};
console.log(JSON.stringify(result, null, 2));
