// Postgres connection, schema setup and seeding from the files in data/.
import fs from "node:fs";
import crypto from "node:crypto";
import pg from "pg";

// numeric columns come back as strings by default; scores are small, so numbers are safe.
pg.types.setTypeParser(1700, (v) => (v == null ? null : parseFloat(v)));
pg.types.setTypeParser(20, (v) => (v == null ? null : parseInt(v, 10)));

const file = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

let pool = null;
export function db() {
  if (!pool) {
    // Direct (unpooled) connection when offered: the sync's session advisory lock needs one backend.
    const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const local = /@(localhost|127\.0\.0\.1|db)[:/]/.test(url);
    pool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.DB_POOL_MAX || 3),
      ssl: local || /sslmode=disable/.test(url) ? false : { rejectUnauthorized: true },
      idleTimeoutMillis: 10_000,
    });
  }
  return pool;
}

export async function tx(fn) {
  const c = await db().connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// Multi-row insert in chunks (Postgres allows 65,535 parameters per statement).
export async function insertMany(c, table, cols, rows, returning = "") {
  const out = [];
  const per = Math.max(1, Math.floor(60000 / cols.length));
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const params = [];
    const values = chunk.map((r) => `(${r.map((v) => { params.push(v); return `$${params.length}`; }).join(",")})`).join(",");
    const res = await c.query(`INSERT INTO ${table} (${cols.join(",")}) VALUES ${values} ${returning}`, params);
    out.push(...res.rows);
  }
  return out;
}

export const config = () => JSON.parse(file("data/league.json"));

export async function getState(c, key) {
  const r = await c.query("SELECT value, updated_at FROM sync_state WHERE key = $1", [key]);
  return r.rows[0] || null;
}
export async function setState(c, key, value) {
  await c.query(`INSERT INTO sync_state (key, value, updated_at) VALUES ($1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, value == null ? null : String(value)]);
}

// Create tables, then load the manager list and archived ESPN seasons whenever those files change.
let ready = null;
export function ensureReady() {
  ready ||= (async () => {
    await db().query(file("server/schema.sql"));
    const { writeSeason } = await import("./store.js");
    const managers = file("data/managers.json");
    const archives = fs.readdirSync(new URL("../data/archive/", import.meta.url)).filter((f) => f.endsWith(".json")).sort();
    const archiveText = archives.map((f) => file(`data/archive/${f}`));
    const hash = crypto.createHash("sha256").update(managers).update(archiveText.join("\n")).digest("hex");
    await tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('league-seed'))");
      if ((await getState(c, "seed_hash"))?.value === hash) return;
      const list = JSON.parse(managers).managers;
      await c.query("DELETE FROM managers WHERE NOT (id = ANY($1))", [list.map((m) => m.id)]);
      for (const m of list) {
        await c.query(`INSERT INTO managers (id, name, sleeper_user_id, espn_owner_id, confirmed) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sleeper_user_id = EXCLUDED.sleeper_user_id,
            espn_owner_id = EXCLUDED.espn_owner_id, confirmed = EXCLUDED.confirmed`,
          [m.id, m.name, m.sleeper || null, m.espn || null, m.confirmed !== false]);
      }
      for (const text of archiveText) await writeSeason(c, JSON.parse(text), { sourceLeagueId: null });
      await setState(c, "seed_hash", hash);
      await bumpVersion(c);
    });
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export async function bumpVersion(c) {
  await c.query(`INSERT INTO sync_state (key, value) VALUES ('data_version', '1')
    ON CONFLICT (key) DO UPDATE SET value = (sync_state.value::bigint + 1)::text, updated_at = now()`);
}
