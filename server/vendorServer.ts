// Owner, 02-Jan-2027: separate Node.js app for the supplier portal at vendors.lngrp.in (GitHub branch "vendors").
// Same MySQL database as system.lngrp.in; serves only the portal pages (dist/vendor.html) and /vendor-api.
// No ERP login or ERP routes exist here. Env: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, VENDOR_AUTH_SECRET,
// APP_PUBLIC_URL (default https://system.lngrp.in), VENDOR_PUBLIC_URL (default https://vendors.lngrp.in), PORT.
import crypto from "crypto";
import express from "express";
import mysql from "mysql2/promise";
import path from "path";
import { fileURLToPath } from "url";
import { registerBlockOrders } from "./blockOrders.js";

const clean = (v: string | undefined) => String(v ?? "").trim().replace(/^["']|["']$/g, "");
const SECRET = clean(process.env.VENDOR_AUTH_SECRET);
if (SECRET.length < 24) { console.error("[vendors] Set VENDOR_AUTH_SECRET (at least 24 characters) in Environment variables."); process.exit(1); }
const TTL = 60 * 60 * 24 * 30;

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
function signToken(payload: Record<string, unknown>) {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64u(JSON.stringify({ ...payload, iat: now, exp: now + TTL }))}`;
  return `${data}.${b64u(crypto.createHmac("sha256", SECRET).update(data).digest())}`;
}
function verifyToken(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = b64u(crypto.createHmac("sha256", SECRET).update(`${parts[0]}.${parts[1]}`).digest());
  if (parts[2].length !== expected.length || !crypto.timingSafeEqual(Buffer.from(parts[2]), Buffer.from(expected))) return null;
  try {
    const body = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return Number(body?.exp || 0) > Date.now() / 1000 ? body : null;
  } catch { return null; }
}

let pool: mysql.Pool | null = null;
async function getPool() {
  if (pool) return pool;
  const host = clean(process.env.DB_HOST) || "127.0.0.1";
  pool = mysql.createPool({
    host, port: parseInt(clean(process.env.DB_PORT) || "3306", 10),
    user: clean(process.env.DB_USER), password: clean(process.env.DB_PASSWORD), database: clean(process.env.DB_NAME),
    waitForConnections: true, connectionLimit: 3, dateStrings: true,
  });
  return pool;
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "10mb" }));
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
app.get("/health", (_req, res) => res.json({ ok: true }));

const deny: express.RequestHandler = (_req, res) => res.status(404).json({ error: "Not found" });
registerBlockOrders(app, {
  mode: "vendor",
  getPool, signToken, verifyToken,
  requireAuth: deny, getRequestUser: async () => null, hasPermission: () => false,
  publish: () => { /* no realtime here; ERP pages refresh on load */ },
  publicUrl: () => (clean(process.env.APP_PUBLIC_URL) || "https://system.lngrp.in").replace(/\/$/, ""),
  vendorUrl: () => (clean(process.env.VENDOR_PUBLIC_URL) || "https://vendors.lngrp.in").replace(/\/$/, ""),
});

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
app.use("/assets", express.static(path.join(dist, "assets"), { immutable: true, maxAge: "1y" }));
app.get(["/favicon.ico", "/app-favicon"], (_req, res) => res.redirect(302, `${(clean(process.env.APP_PUBLIC_URL) || "https://system.lngrp.in").replace(/\/$/, "")}/app-favicon`));
app.use((req, res) => {
  if (req.method !== "GET") return res.status(404).json({ error: "Not found" });
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(dist, "vendor.html"));
});

const port = parseInt(process.env.PORT || "3000", 10);
app.listen(port, () => console.log(`[vendors] Supplier portal on port ${port}`));
