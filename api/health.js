// Vercel serverless function: GET /api/health
import { handleHealth } from "../server/handler.js";

export default async function handler(req, res) {
  try {
    const r = await handleHealth();
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    res.status(r.status).end(r.body);
  } catch {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ ok: false });
  }
}
