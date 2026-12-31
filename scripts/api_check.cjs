const fs = require("node:fs");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const results = [];
async function request(path, token, body) {
  const response = await fetch(`${base}/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { response, data };
}
async function check(name, run) {
  try {
    const info = await run();
    results.push({ check: name, ok: true, ...info });
  } catch (error) {
    results.push({ check: name, ok: false, error: String(error.message || error) });
  }
}
async function login(role) {
  const { response, data } = await request("login", null, {
    name: role,
    password: process.env[`${role.toUpperCase()}_PASSWORD`] || `${role}-local`,
  });
  if (!response.ok) throw new Error(`Local ${role} login rejected (${response.status})`);
  return data.token;
}
async function main() {
  const roles = {
    director: await login("director"),
    observer: await login("observer"),
    analyst: await login("analyst"),
  };
  let health;
  await check("health release identity and response headers", async () => {
    const { response, data } = await request("health");
    health = data;
    if (!response.ok || !data.catalogueHash || !data.modelVersion || !response.headers.get("x-release"))
      throw new Error("Health response is missing identity fields");
    return { status: response.status, release: data.release, node: data.node, catalogueHash: data.catalogueHash, modelVersion: data.modelVersion, xRelease: response.headers.get("x-release") };
  });
  await check("missing token returns 401 with requestId", async () => {
    const { response, data } = await request("api/sky");
    if (response.status !== 401 || !data.requestId) throw new Error(`Expected 401/requestId, got ${response.status}`);
    return { status: response.status, requestIdPresent: true };
  });
  await check("catalogue and trained-model metadata", async () => {
    const { response, data } = await request("api/sky", roles.analyst);
    if (!response.ok || data.model.divisors[3] !== 25 || data.stations.length !== 12 || !data.catalogueHash)
      throw new Error("Catalogue metadata mismatch");
    return { status: response.status, stationCount: data.stations.length, modelVersion: data.model.version, windDivisor: data.model.divisors[3], catalogueHash: data.catalogueHash };
  });
  await check("comparison exposes threshold policy", async () => {
    const { response, data } = await request("api/compare?extra=0", roles.analyst);
    if (!response.ok || !data.policy70 || !data.unusedCredits || !data.undistinguishedPairs)
      throw new Error("Compare response is incomplete");
    return { status: response.status, policyThreshold: data.policy70.threshold, policySites: data.policy70.sites };
  });
  for (const [label, path] of [["blank extra rejected", "api/compare?extra="], ["bad extra rejected", "api/compare?extra=2"], ["blank historical version rejected", "api/night/probe?at="], ["negative historical version rejected", "api/night/probe?at=-1"], ["float historical version rejected", "api/night/probe?at=1.5"], ["blank upto rejected", "api/night/probe/events?upto="]]) {
    await check(label, async () => {
      const { response, data } = await request(path, roles.analyst);
      if (response.status !== 400 || !data.requestId) throw new Error(`Expected 400/requestId, got ${response.status}`);
      return { status: response.status, requestIdPresent: true };
    });
  }
  await check("invalid campaign identifier rejected", async () => {
    const { response, data } = await request("api/night/INVALID!", roles.analyst);
    if (response.status !== 400 || !data.requestId) throw new Error(`Expected 400/requestId, got ${response.status}`);
    return { status: response.status, requestIdPresent: true };
  });
  const campaign = `cache-check-${Date.now()}`;
  const path = `api/night/${campaign}`;
  const cacheStates = [];
  await check("cache cold warm post-write and historical bypass", async () => {
    let result = await request(path, roles.analyst);
    cacheStates.push(result.response.headers.get("x-cache"));
    if (!result.response.ok) throw new Error("Cold read failed");
    result = await request(path, roles.analyst);
    cacheStates.push(result.response.headers.get("x-cache"));
    if (!result.response.ok) throw new Error("Warm read failed");
    const plan = await request(path, roles.director, {
      key: `plan-${campaign}`, version: 0, action: "plan", sites: ["Dadu"],
    });
    if (!plan.response.ok) throw new Error(`Plan failed (${plan.response.status})`);
    result = await request(path, roles.analyst);
    cacheStates.push(result.response.headers.get("x-cache"));
    result = await request(`${path}?at=0`, roles.analyst);
    cacheStates.push(result.response.headers.get("x-cache"));
    const expected = cacheStates[0] === "OFF"
      ? ["OFF", "OFF", "OFF", "BYPASS"]
      : ["MISS", "HIT", "MISS", "BYPASS"];
    if (JSON.stringify(cacheStates) !== JSON.stringify(expected))
      throw new Error(`Unexpected cache sequence ${cacheStates.join(",")}`);
    return {
      statuses: cacheStates,
      mode: cacheStates[0] === "OFF" ? "Redis is not configured in this offline run; Redis cold/warm/invalidation still require the Compose profile." : "Redis read path exercised",
    };
  });
  await check("role separation returns 403", async () => {
    const { response, data } = await request(path, roles.observer, {
      key: `lock-${campaign}`, version: 1, action: "lock",
    });
    if (response.status !== 403 || !data.requestId) throw new Error(`Expected 403/requestId, got ${response.status}`);
    return { status: response.status, requestIdPresent: true };
  });
  await check("replay returns original result with replay marker", async () => {
    const body = { key: `replay-${campaign}`, version: 1, action: "plan", sites: ["Gul"] };
    const first = await request(path, roles.director, body);
    const replay = await request(path, roles.director, body);
    if (!first.response.ok || !replay.response.ok || first.response.headers.get("x-outcome") !== "accepted" || replay.response.headers.get("x-outcome") !== "replayed" || first.data.version !== replay.data.version)
      throw new Error("Idempotent replay mismatch");
    return { firstOutcome: first.response.headers.get("x-outcome"), replayOutcome: replay.response.headers.get("x-outcome"), version: replay.data.version };
  });
  await check("events cutoff exports the requested prefix", async () => {
    const { response, data } = await request(`${path}/events?upto=1`, roles.analyst);
    if (!response.ok || data.length !== 1 || data[0].version !== 1)
      throw new Error("Event cutoff mismatch");
    return { status: response.status, eventCount: data.length, lastVersion: data.at(-1)?.version };
  });
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: base,
    runtime: { release: health?.release, node: health?.node, catalogueHash: health?.catalogueHash, modelVersion: health?.modelVersion },
    checks: results,
    summary: { passed: results.filter((item) => item.ok).length, failed: results.filter((item) => !item.ok).length },
    note: "No bearer token or password is included in this report.",
  };
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync("evidence/api_check.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.failed) process.exitCode = 1;
}
main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
