/** Admin only: users, Gmail login, rules. */
const express = require("express");
const crypto = require("crypto");
const auth = require("../services/auth");
const accounts = require("../services/accounts");
const settings = require("../services/settings");
const gmail = require("../services/gmail");
const mailboxes = require("../services/mailboxes");
const { dayOf } = require("../services/worker");
const wa = require("../services/whatsapp");
const rewrite = require("../services/rewrite");
const config = require("../config");
const { col, setMeta } = require("../db");
const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const fail = (m, code = 400) => Object.assign(new Error(m), { bad: true, code });

const checkName = (u) => { if (!/^[a-z0-9][a-z0-9._@-]{2,39}$/.test(u)) throw fail("Username: 3 to 40 characters, only a-z, 0-9 and . _ - @"); if (u === auth.adminName()) throw fail("This username belongs to the admin. Choose another one."); };
const checkPass = (p, u) => { if (typeof p !== "string" || p.length < 8 || p.length > 200) throw fail("Password: at least 8 characters."); if (p.toLowerCase() === u) throw fail("The password must not be the username."); };
const label = (v) => String(v || "").replace(/\s+/g, " ").trim().slice(0, 60);

router.get("/users", wrap(async (req, res) => {
  const l = await col("leads"), rows = await l.aggregate([{ $group: { _id: "$owner", leads: { $sum: 1 }, replied: { $sum: { $cond: [{ $eq: ["$stage", "replied"] }, 1, 0] } }, interested: { $sum: { $cond: [{ $eq: ["$outcome", "interested"] }, 1, 0] } } } }]).toArray();
  const sent = Object.fromEntries((await (await col("messages")).aggregate([{ $match: { dir: "out", status: "sent" } }, { $group: { _id: "$owner", n: { $sum: 1 } } }]).toArray()).map((r) => [r._id, r.n]));
  const stat = (id) => { const r = rows.find((x) => x._id === id) || {}; return { leads: r.leads || 0, replied: r.replied || 0, interested: r.interested || 0, sent: sent[id] || 0 }; };
  const users = (await accounts.listUsers()).map((u) => ({ id: u.id, username: u.deletedAt ? u.oldUsername : u.username, name: u.name, active: u.active, deleted: Boolean(u.deletedAt), lastLoginAt: u.lastLoginAt, ...stat(u.id) }));
  res.json({ users: [{ id: "admin", admin: true, username: auth.adminName(), name: "Admin (you)", active: true, ...stat("admin") }, ...users.filter((u) => !u.deleted || u.leads)] });
}));
router.post("/users", wrap(async (req, res) => {
  const username = auth.nameOf(req.body?.username); checkName(username); checkPass(req.body?.password, username);
  const u = { id: accounts.newId(), username, name: label(req.body.name), passwordHash: await auth.hashPassword(req.body.password), active: true, version: 1, createdAt: new Date().toISOString(), lastLoginAt: null, lastSeenAt: null, deletedAt: null };
  await accounts.insertUser(u);
  res.status(201).json({ user: { id: u.id, username } });
}));
router.patch("/users/:id", wrap(async (req, res) => {
  const u = await accounts.getUser(req.params.id), b = req.body || {}, set = {};
  if (!u || u.deletedAt) throw fail("User not found. Reload the list.", 404);
  if (b.name !== undefined) set.name = label(b.name);
  const username = b.username !== undefined ? auth.nameOf(b.username) : u.username;
  if (username !== u.username) { checkName(username); set.username = username; }
  if (b.password) { checkPass(b.password, username); set.passwordHash = await auth.hashPassword(b.password); }
  if (typeof b.active === "boolean") set.active = b.active;
  if (Object.keys(set).length) await accounts.updateUser(u.id, set, Boolean(set.passwordHash) || set.active === false);
  if (set.username) { await (await col("leads")).updateMany({ owner: u.id }, { $set: { ownerName: username } }); }
  auth.forget(u.id);
  res.json({ user: { id: u.id, username } });
}));
// The leads stay: they go to the admin, so that nobody is written to twice
router.delete("/users/:id", wrap(async (req, res) => {
  const u = await accounts.getUser(req.params.id);
  if (!u || u.deletedAt) throw fail("User not found. Reload the list.", 404);
  await accounts.updateUser(u.id, { active: false, deletedAt: new Date().toISOString(), oldUsername: u.username, username: `deleted:${u.id}`, passwordHash: null }, true);
  auth.forget(u.id);
  await (await col("messages")).updateMany({ owner: u.id, status: { $in: ["draft", "approved"] } }, { $set: { status: "cancelled", error: "User deleted" } });
  await (await col("messages")).updateMany({ owner: u.id }, { $set: { owner: "admin" } });
  const r = await (await col("leads")).updateMany({ owner: u.id }, { $set: { owner: "admin", ownerName: auth.adminName() } });
  res.json({ success: true, moved: r.modifiedCount });
}));

// ---- AI rewrite ----
const asBad = (e) => { throw e.bad ? fail(e.message) : e; };
router.get("/ai", wrap(async (req, res) => res.json({ ai: await rewrite.get() })));
router.put("/ai", wrap(async (req, res) => res.json({ ai: await rewrite.save(req.body || {}).catch(asBad) })));
router.post("/ai/try", wrap(async (req, res) => {
  const subject = String(req.body?.subject || "").trim().slice(0, 200), body = String(req.body?.body || "").trim().slice(0, 10000);
  if (!subject || !body) throw fail("Write a subject and a text first.");
  res.json(await rewrite.sample({ subject, body }).catch(asBad));
}));
router.get("/settings", wrap(async (req, res) => res.json({ settings: await settings.get(), gmail: await gmail.status(), whatsapp: { api: wa.ready(), hook: wa.hookReady(), url: `${config.publicUrl}/hooks/whatsapp` }, local: config.isLocal })));
router.put("/settings", wrap(async (req, res) => {
  const before = await settings.get(), s = await settings.save(req.body || {});
  if (before.paused && !s.paused) { await setMeta("queue", { nextAt: 0 }); await (await col("mailboxes")).updateMany({ rest: { $in: [null] } }, { $set: { nextAt: 0 } }); }
  res.json({ settings: s });
}));

// ---- sending accounts: the secret and the logins never leave the server ----
router.get("/mailboxes", wrap(async (req, res) => {
  const a = await mailboxes.app(), used = await mailboxes.sentOn(dayOf(Date.now())), s = await settings.get();
  res.json({ app: { id: a.id, saved: Boolean(a.id && a.secret) }, redirect: (await gmail.status()).redirect, perAccount: s.perAccount,
    accounts: (await mailboxes.list()).map((b) => ({ email: b._id, on: b.on, problem: b.problem || (b.refresh ? null : "Add this account again."), rest: b.rest && b.nextAt > Date.now() ? { why: b.rest, until: b.nextAt } : null, today: used[b._id] || 0, checkedAt: b.checkedAt || null })) });
}));
router.put("/google-app", wrap(async (req, res) => { await mailboxes.saveApp(req.body?.id, req.body?.secret); res.json({ success: true }); }));
router.patch("/mailboxes/:email", wrap(async (req, res) => { await mailboxes.set(String(req.params.email), { on: Boolean(req.body?.on) }); res.json({ success: true }); }));
router.delete("/mailboxes/:email", wrap(async (req, res) => { await gmail.disconnect(String(req.params.email)); res.json({ success: true }); }));

// ---- Google login ----
const gm = express.Router();
const STATE = "desk_gmail";
gm.get("/connect", wrap(async (req, res) => {
  if (!(await gmail.ready())) return res.redirect("/?gmail=setup#accounts");
  const state = crypto.randomBytes(24).toString("hex");
  res.cookie(STATE, state, { httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: 600000, path: "/api/gmail" });
  res.redirect(await gmail.authUrl(state));
}));
gm.get("/callback", async (req, res) => {
  const want = req.cookies[STATE] || "", got = String(req.query.state || "");
  res.clearCookie(STATE, { path: "/api/gmail" });
  const back = (m) => res.redirect(`/?gmail=${encodeURIComponent(m)}#accounts`);
  if (!want || want.length !== got.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got))) return back("The login took too long. Press Add again.");
  if (!req.query.code) return back("Google did not give access. Press Add again and allow it.");
  try { await gmail.connectWith(String(req.query.code)); back("ok"); } catch (e) { console.error("Gmail login:", e.message); back(e.message.slice(0, 200)); }
});
module.exports = { admin: router, gmailLogin: gm };
