// GET /api/league: the whole league from the database, syncing from Sleeper first if stale.
// Shared by the Vercel function (api/league.js) and the Docker server (server/local.js).
import crypto from "node:crypto";
import { db, ensureReady, getState, config } from "./db.js";
import { syncIfStale, staleAfter } from "./sync.js";
import { readLeague } from "./store.js";

let cached = { version: null, body: null, etag: null };
// Which deploy this is, so open pages can tell when the site itself has been updated.
const BUILD = process.env.VERCEL_DEPLOYMENT_ID || process.env.BUILD_ID || null;

export async function handleLeague({ ifNoneMatch } = {}) {
  await ensureReady();
  let syncError = null;
  try {
    await syncIfStale();
  } catch (e) {
    // Serve what the database has; the next request tries again.
    console.error("sync failed:", e);
    syncError = "Couldn't reach Sleeper on the last try; showing the most recent saved data.";
  }

  const pool = db();
  const [version, last, mode] = await Promise.all([getState(pool, "data_version"), getState(pool, "last_sync"), getState(pool, "mode")]);
  const key = `${version?.value}|${last?.value}|${mode?.value}|${syncError}`;
  if (cached.version !== key) {
    const league = await readLeague(pool);
    const body = JSON.stringify({
      title: config().title,
      build: BUILD,
      syncedAt: last?.value || null,
      mode: mode?.value || "season",
      refreshSeconds: Math.round(staleAfter(mode?.value) / 1000),
      warning: syncError,
      ...league,
    });
    // Hash only the league data, so a sync that changed nothing still matches the browser's copy.
    const etag = `"${crypto.createHash("sha1").update(JSON.stringify(league.seasons)).update(JSON.stringify(league.race)).update(JSON.stringify(league.whatIf)).update(JSON.stringify(league.raceHistory)).update(JSON.stringify(league.live)).update(String(syncError)).update(String(BUILD)).digest("base64url")}"`;
    cached = { version: key, body, etag };
  }
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    ETag: cached.etag,
    // Browsers always revalidate (cheap 304s); the CDN may share a copy for a few seconds.
    "Cache-Control": "public, max-age=0, must-revalidate",
    "CDN-Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
  };
  if (ifNoneMatch && ifNoneMatch === cached.etag) return { status: 304, headers, body: "" };
  return { status: 200, headers, body: cached.body };
}

export async function handleHealth() {
  await ensureReady();
  const last = await getState(db(), "last_sync");
  return { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify({ ok: true, lastSync: last?.value || null }) };
}
