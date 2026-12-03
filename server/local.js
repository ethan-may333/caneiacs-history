// Small HTTP server for running the API outside Vercel (Docker, local dev). Port 3000.
import http from "node:http";
import { handleLeague, handleHealth } from "./handler.js";

const PORT = Number(process.env.PORT || 3000);

http.createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  try {
    let r;
    if (req.method !== "GET" && req.method !== "HEAD") r = { status: 405, headers: { Allow: "GET, HEAD" }, body: "" };
    else if (path === "/api/league") r = await handleLeague({ ifNoneMatch: req.headers["if-none-match"] });
    else if (path === "/api/health") r = await handleHealth();
    else r = { status: 404, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Not found" }) };
    res.writeHead(r.status, r.headers);
    res.end(req.method === "HEAD" ? undefined : r.body);
  } catch (e) {
    console.error(e);
    res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: "The league database isn't reachable right now. Try again in a minute." }));
  }
}).listen(PORT, () => console.log(`league api on :${PORT}`));
