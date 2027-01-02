/** The Gmail accounts that send. Added by the admin on the dashboard. Keys and logins are stored encrypted. */
const crypto = require("crypto");
const config = require("../config");
const { col, getMeta, setMeta, secret } = require("../db");

// The key for the encryption is not stored next to the data on a server (SECRET_KEY or ADMIN_PASSWORD).
const key = async () => crypto.scryptSync(process.env.SECRET_KEY || process.env.ADMIN_PASSWORD || (await secret()), "lead-desk-mailboxes", 32);
async function lock(text) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", await key(), iv); const d = Buffer.concat([c.update(text, "utf8"), c.final()]); return [iv, c.getAuthTag(), d].map((b) => b.toString("base64")).join("."); }
function open(v, k) { const [iv, tag, d] = String(v).split(".").map((x) => Buffer.from(x, "base64")); const c = crypto.createDecipheriv("aes-256-gcm", k, iv); c.setAuthTag(tag); return Buffer.concat([c.update(d), c.final()]).toString("utf8"); }
const unlock = async (v) => open(v, await key());

/** Client ID and secret of the Google project: from the dashboard, else from .env. */
async function app() {
  const m = await getMeta("google-app");
  if (m && m.id) { try { return { id: m.id, secret: await unlock(m.secret), from: "panel" }; } catch (e) { return { id: m.id, secret: "", from: "panel" }; } }
  return { id: config.google.id, secret: config.google.secret, from: config.google.id ? "env" : null };
}
async function saveApp(id, sec) {
  const bad = (m) => { throw Object.assign(new Error(m), { bad: true }); };
  id = String(id || "").trim(); sec = String(sec || "").trim();
  if (!/^[\w.-]{3,200}$/.test(id)) bad("Enter the Client ID exactly as Google shows it.");
  const old = await app();
  if (!sec) sec = old.id === id ? old.secret : "";
  if (!sec || sec.length > 200 || /\s/.test(sec)) bad("Enter the Client secret exactly as Google shows it.");
  await setMeta("google-app", { id, secret: await lock(sec) });
}

/** The one account of the older version becomes the first account here. */
let moved = null;
async function migrate() {
  const all = await col("mailboxes"), m = await getMeta("gmail");
  if (!m || !m.refresh || !m.email) return;
  if (!(await all.findOne({ _id: m.email }))) {
    let refresh = null;
    try { refresh = open(m.refresh, crypto.scryptSync(config.google.secret, "lead-desk-gmail", 32)); } catch (e) { /* asked to connect again */ }
    await all.insertOne({ _id: m.email, clientId: config.google.id, clientSecret: await lock(config.google.secret || "-"), refresh: refresh ? await lock(refresh) : null, on: true, problem: refresh ? m.problem || null : "Add this account again.", connectedAt: m.connectedAt || new Date().toISOString(), lastSync: m.lastSync || Date.now() - 60000, nextAt: 0 });
  }
  await (await col("messages")).updateMany({ channel: "email", mailbox: { $exists: false } }, { $set: { mailbox: m.email } });
  await setMeta("gmail", { refresh: null });
}
async function list() {
  if (!moved) moved = migrate().catch((e) => { moved = null; throw e; });
  await moved;
  return (await col("mailboxes")).find({}).sort({ connectedAt: 1 }).toArray();
}
const get = async (email) => (await list()).find((b) => b._id === email) || null;
const connected = (b) => Boolean(b.refresh && !b.problem);
const set = async (email, values) => (await col("mailboxes")).updateOne({ _id: email }, { $set: values });
const remove = async (email) => (await col("mailboxes")).deleteOne({ _id: email });
/** E-mails of one day, per account. Counted from the messages, so removing and adding an account does not reset it. */
async function sentOn(day) {
  const rows = await (await col("messages")).aggregate([{ $match: { day, channel: "email" } }, { $group: { _id: "$mailbox", n: { $sum: 1 } } }]).toArray();
  const sum = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  for (const g of await (await col("meta")).find({ gone: true, day }).toArray()) sum[g.box] = (sum[g.box] || 0) + g.n;
  return sum;
}
/** Leads are about to be deleted with their messages: today's e-mails to them stay in the count. */
async function keepCount(leadIds, day) {
  const meta = await col("meta");
  const rows = await (await col("messages")).aggregate([{ $match: { leadId: { $in: leadIds }, day, channel: "email", mailbox: { $type: "string" } } }, { $group: { _id: "$mailbox", n: { $sum: 1 } } }]).toArray();
  for (const r of rows) await meta.updateOne({ _id: `gone-${day}-${r._id}` }, { $set: { gone: true, day, box: r._id }, $inc: { n: r.n } }, { upsert: true });
  await meta.deleteMany({ gone: true, day: { $lt: day } });
}
/** A conversation stays with the account that started it. */
async function ofLead(leadId) {
  const last = await (await col("messages")).findOne({ leadId, channel: "email", threadId: { $type: "string" }, kind: { $nin: ["bounce", "auto"] } }, { sort: { at: -1 } });
  return last ? last.mailbox || null : null;
}
module.exports = { app, saveApp, list, get, connected, set, remove, sentOn, keepCount, ofLead, lock, unlock };
