// Vercel serverless function: GET /api/league
import { handleLeague } from "../server/handler.js";

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).end();
  }
  try {
    const r = await handleLeague({ ifNoneMatch: req.headers["if-none-match"] });
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    res.status(r.status).end(req.method === "HEAD" ? undefined : r.body);
  } catch (e) {
    console.error(e);
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ error: "The league database isn't reachable right now. Try again in a minute." });
  }
}
