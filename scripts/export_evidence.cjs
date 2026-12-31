const fs = require("node:fs");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
async function request(path, token) {
  const response = await fetch(`${base}/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`Evidence request failed (${response.status})`);
  return data;
}
async function main() {
  const login = await fetch(`${base}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "analyst",
      password: process.env.ANALYST_PASSWORD || "analyst-local",
    }),
  });
  if (!login.ok) throw new Error("Local analyst login failed; no credential is saved");
  const { token } = await login.json();
  const campaign = process.argv[2] || "meridian-rehearsal";
  const events = await request(`api/night/${campaign}/events`, token);
  const publication = await request(`api/night/${campaign}`, token);
  const review = await request(`api/night/${campaign}/review`, token);
  if (publication.phase !== "Sealed" || events.length !== 9)
    throw new Error(`Expected sealed Meridian v9; got ${publication.phase} v${publication.version}, ${events.length} events`);
  const safeEvents = events.map(({ seq, campaign: id, version, actor, key, command, snapshot, at, catalogueHash, modelVersion }) => ({
    seq, campaign: id, version, actor, key, command, snapshot, at, catalogueHash, modelVersion,
  }));
  const packageData = {
    campaign,
    opening: {
      phase: "Draft", version: 0, sites: [], reports: [],
      catalogueHash: events[0].snapshot.catalogueHash,
      modelVersion: events[0].snapshot.modelVersion,
      catalogue: events[0].snapshot.catalogue,
      modelInfo: events[0].snapshot.modelInfo,
      forecasts: events[0].snapshot.forecasts,
    },
    events: safeEvents,
    publishedState: publication,
    review,
    exportedAt: new Date().toISOString(),
    note: "No password, bearer token, or Authorization header is stored.",
  };
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync("evidence/meridian_journal.json", JSON.stringify(packageData, null, 2) + "\n");
  const halfway = { ...packageData, events: safeEvents.slice(0, 4), publishedState: safeEvents[3].snapshot };
  fs.writeFileSync("evidence/meridian_halfway_v4.json", JSON.stringify(halfway, null, 2) + "\n");
  console.log(JSON.stringify({ campaign, events: events.length, version: publication.version, phase: publication.phase, posteriorSum: review.sumP, verdict: review.verdict, files: ["evidence/meridian_journal.json", "evidence/meridian_halfway_v4.json"] }, null, 2));
}
main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
