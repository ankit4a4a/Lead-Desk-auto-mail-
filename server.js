const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");
const config = require("./src/config");
const db = require("./src/db");
const auth = require("./src/services/auth");
const worker = require("./src/services/worker");
const gmail = require("./src/services/gmail");
const wa = require("./src/services/whatsapp");
const { session, requireLogin, requireAdmin, sameSiteOnly, securityHeaders } = require("./src/middleware/session");
const { admin, gmailLogin } = require("./src/routes/admin");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? (config.hosted ? 1 : 0)) || false);
app.get("/healthz", (req, res) => res.send("ok"));
app.use(securityHeaders);
app.use(require("./src/routes/open")); // before the JSON reader: the WhatsApp signature needs the raw text
app.use(sameSiteOnly);
app.use("/api/leads/import", express.json({ limit: "3mb" }));
app.use(express.json({ limit: "200kb" }));
app.use(cookieParser());
const PUBLIC = path.join(__dirname, "public");
app.use("/assets", express.static(path.join(PUBLIC, "assets"), { maxAge: 0 }));
app.use(session);
app.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
app.get("/login", (req, res) => (req.user ? res.redirect("/") : res.sendFile(path.join(PUBLIC, "login.html"))));
app.get(["/", "/index.html"], (req, res) => (req.user ? res.sendFile(path.join(PUBLIC, "index.html")) : res.redirect("/login")));
app.use("/api/auth", require("./src/routes/auth"));
app.use("/api", requireLogin);
app.use("/api/gmail", requireAdmin, gmailLogin);
app.use("/api/admin", requireAdmin, admin);
app.use("/api", require("./src/routes/leads"));
app.use("/api", require("./src/routes/mail"));
app.use((req, res) => res.status(404).json({ error: "Not found" }));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.bad) return res.status(typeof err.code === "number" ? err.code : 400).json({ error: err.message });
  if (err.code === "NAME_TAKEN") return res.status(409).json({ error: err.message });
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.status === 413 ? "Too much at once. A file can have up to 15 MB." : "The request could not be read." });
  console.error(db.safeMessage(err));
  res.status(503).json({ error: "The server or database did not answer. Try again in a moment." });
});

const server = app.listen(config.port, config.loginOff ? "127.0.0.1" : "0.0.0.0", async () => {
  console.log(`Mail Sender is running: ${config.publicUrl}`);
  if (config.hosted && config.isLocal) console.log("[!] The address of this server is not known. Add PUBLIC_URL=https://your-address and deploy again.");
  try { await db.connect(); console.log(`[ok] MongoDB connected (database "${config.mongoDb}")`); } catch (e) { console.log(`[!] MongoDB NOT connected: ${db.safeMessage(e)}\n    Check MONGODB_URI, and in Atlas: Network Access -> 0.0.0.0/0 for a server`); }
  if (config.loginOff) console.log("[ok] No login on this computer (LOGIN=on in .env switches it on). On a server the login is always on.");
  else console.log(auth.adminReady() ? `[ok] Admin "${auth.adminName()}" (from .env)` : "[!] ADMIN_PASSWORD not set - nobody can log in as admin");
  console.log((await gmail.ready().catch(() => false)) ? `[ok] Google keys found. Redirect address for Google: ${config.publicUrl}/api/gmail/callback` : `[-] No Google keys yet: add them under Gmail accounts. Redirect address: ${config.publicUrl}/api/gmail/callback`);
  if (config.wa.on) console.log(wa.ready() ? `[ok] WhatsApp API on${wa.hookReady() ? "" : " - but WA_VERIFY_TOKEN / WA_APP_SECRET are missing, answers cannot come in"}` : "[-] WhatsApp API not set - WhatsApp works with one click per lead");
  worker.start();
});
// an e-mail that is going out right now is noted first, else it would be shown as "not sure if it was sent"
async function shutdown() { setTimeout(() => process.exit(0), 8000).unref(); server.close(); await worker.stopWorker(); await db.close(); process.exit(0); }
process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
