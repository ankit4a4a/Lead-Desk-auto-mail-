const express = require("express");
const { col, newId } = require("../db");
const leads = require("../services/leads");
const c = require("../services/contacts");
const settings = require("../services/settings");
const wa = require("../services/whatsapp");
const waauto = require("../services/waauto");
const worker = require("../services/worker");
const { fill, missing } = require("../services/fill");
const mailing = require("../services/mailing");
const mailboxes = require("../services/mailboxes");
const { readFile } = require("../services/files");
const config = require("../config");
const { fail } = leads;
const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const STAGES = ["new", "waiting", "replied", "closed", "failed"];
const OUTCOMES = [null, "interested", "not_interested", "later"];
const now = () => new Date().toISOString();
const view = ({ _id, keys, ...l }) => ({ id: _id, ...l, first: l.name ? c.firstName(l.name) : "", mobile: l.phones.find(c.isMobile) || null });
const msg = ({ _id, owner, claimedAt, ...m }) => ({ id: _id, ...m });
const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 2000) : []);
const re = (v) => new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

router.get("/info", wrap(async (req, res) => {
  const s = await settings.get(), g = await require("../services/gmail").status();
  const [unread, drafts] = await Promise.all([(await col("leads")).countDocuments({ ...leads.seen(req.user), unread: true }), (await col("messages")).countDocuments({ ...leads.seen(req.user), status: "draft" })]);
  res.json({ senderName: s.senderName, waNumber: s.waNumber, waApi: wa.ready(), gmail: { connected: g.connected, email: g.email, problem: g.problem }, unread, drafts });
}));

// ---------------- leads ----------------
router.get("/leads", wrap(async (req, res) => {
  const all = await col("leads"), base = { ...leads.seen(req.user) };
  if (req.user.role === "admin" && req.query.owner) base.owner = String(req.query.owner);
  const counts = Object.fromEntries((await all.aggregate([{ $match: base }, { $group: { _id: "$stage", n: { $sum: 1 } } }]).toArray()).map((r) => [r._id, r.n]));
  const unread = await all.countDocuments({ ...base, unread: true });
  const q = { ...base };
  const stages = String(req.query.stage || "").split(",").filter((x) => STAGES.includes(x));
  if (stages.length) q.stage = { $in: stages };
  if (req.query.only === "allowed") q.allowed = true;
  if (req.query.only === "stop") q.stop = true;
  if (["interested", "not_interested", "later"].includes(req.query.only)) q.outcome = req.query.only;
  const text = String(req.query.q || "").trim().slice(0, 80);
  if (text) q.$or = ["name", "company", "city", "emails", "phones", "note"].map((f) => ({ [f]: re(text) }));
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
  const list = await all.find(q).sort({ unread: -1, updatedAt: -1 }).limit(limit + 1).toArray();
  const rows = list.slice(0, limit).map(view), state = {};
  for (const m of await (await col("messages")).find({ leadId: { $in: rows.map((l) => l.id) }, channel: "email", dir: "out", status: { $in: ["approved", "sending", "failed"] } }).sort({ at: 1 }).project({ leadId: 1, status: 1, error: 1, kind: 1 }).toArray()) state[m.leadId] = { id: m._id, status: m.status, error: m.error || null, kind: m.kind };
  res.json({ leads: rows.map((l) => ({ ...l, mail: state[l.id] || null })), more: list.length > limit, counts, unread, total: await all.countDocuments(q) });
}));
router.post("/leads", wrap(async (req, res) => {
  const l = await leads.create(req.user, req.body || {});
  res.status(201).json({ lead: view(l), planned: await mailing.auto(req.user, [l._id]) });
}));

/** Pasted text or an uploaded file. Without save only a preview. */
async function importRows(user, found, { save, other }) {
  if (!found.length) throw fail("No rows found in this list.");
  if (found.length > 10000) throw fail(`This list has ${found.length} rows. Up to 10000 at once, please split it.`);
  const bad = (r) => (!r.emails.length && !r.phones.length ? "No valid e-mail or number" : !r.name && !r.company && !r.emails.length ? "No name and no company" : null);
  const others = found.filter((r) => r.other && !bad(r)).length, rows = other ? found : found.filter((r) => !r.other || bad(r)), good = rows.filter((r) => !bad(r));
  const r = await leads.createMany(user, good, save), out = { total: found.length, good: r.fresh, mail: r.mail, twice: r.twice, stop: r.stop, skipped: rows.length - good.length, others, ...(found.info || {}) };
  if (save) return { ...out, added: r.fresh, planned: await mailing.auto(user, r.ids) };
  return { ...out, rows: [...good.slice(0, 50), ...rows.filter(bad).slice(0, 10)].map((x) => ({ ...x, problem: bad(x) })) };
}
router.post("/leads/import", wrap(async (req, res) => res.json(await importRows(req.user, c.parseRows(req.body?.text), { save: Boolean(req.body?.save), other: true }))));
router.post("/leads/file", express.raw({ type: () => true, limit: "15mb" }), wrap(async (req, res) => res.json(await importRows(req.user, readFile(req.body), { save: req.query.save === "1", other: req.query.other === "1" }))));

const remove = async (list) => {
  // whoever asked for silence stays blocked, also when the same row is uploaded again
  const quiet = list.filter((l) => l.stop).flatMap((l) => l.keys), ids = list.map((l) => l._id);
  if (quiet.length) await (await col("blocked")).bulkWrite(quiet.map((k) => ({ updateOne: { filter: { _id: k }, update: { $set: { at: now() } }, upsert: true } })));
  await mailboxes.keepCount(ids, worker.dayOf(Date.now())); // what went out today still counts for the daily limit
  await (await col("messages")).deleteMany({ leadId: { $in: ids } });
  return (await (await col("leads")).deleteMany({ _id: { $in: ids } })).deletedCount;
};
router.post("/leads/delete", wrap(async (req, res) => res.json({ deleted: await remove(await (await col("leads")).find({ ...leads.seen(req.user), _id: { $in: ids(req.body?.ids) } }).toArray()) })));

router.get("/leads/:id", wrap(async (req, res) => {
  const l = await leads.mine(req.user, req.params.id);
  const list = await (await col("messages")).find({ leadId: l._id }).sort({ at: 1 }).limit(500).toArray();
  if (l.unread && !req.query.peek) await (await col("leads")).updateOne({ _id: l._id }, { $set: { unread: false } }); // opened = read
  res.json({ lead: view(l), messages: list.map(msg), waOpen: wa.ready() && (await wa.windowOpen(l._id)) });
}));
router.patch("/leads/:id", wrap(async (req, res) => {
  const l = await leads.mine(req.user, req.params.id), b = req.body || {}, set = {};
  for (const k of ["name", "company"]) if (b[k] !== undefined) set[k] = c.text(b[k]);
  if (b.city !== undefined) set.city = c.text(b.city, 60);
  if (b.note !== undefined) set.note = String(b.note).trim().slice(0, 2000);
  if (b.emails !== undefined || b.phones !== undefined) {
    const next = { emails: b.emails === undefined ? l.emails : c.emails(b.emails), phones: b.phones === undefined ? l.phones : c.phones(b.phones) };
    if (!next.emails.length && !next.phones.length) throw fail("Keep at least one valid e-mail or phone number.");
    Object.assign(set, next, { keys: c.keysOf(next) });
    if (l.badEmail && !next.emails.includes(l.badEmail)) { set.badEmail = null; if (l.stage === "failed") set.stage = "new"; }
  }
  if (set.name === "" && !(set.company ?? l.company) && !(set.emails || l.emails).length) throw fail("Enter a name or a company.");
  if (b.outcome !== undefined) { if (!OUTCOMES.includes(b.outcome)) throw fail("Unknown result"); set.outcome = b.outcome; }
  if (b.stage !== undefined) { if (!["new", "closed", "replied"].includes(b.stage)) throw fail("Unknown list"); set.stage = b.stage; }
  if (b.allowed === true) {
    if (l.stop) throw fail("This lead does not want to be contacted.");
    const why = c.text(b.allowedNote, 200);
    if (!l.allowed && !why) throw fail("Write how the lead agreed, e.g. \"said yes on the phone\".");
    Object.assign(set, { allowed: true, allowedNote: why || l.allowedNote, allowedAt: now() });
  } else if (b.allowed === false) set.allowed = false;
  if (b.stop === true) await leads.stop(l._id, "Set by hand"); else if (b.stop === false) Object.assign(set, { stop: false, stopWhy: null });
  if (set.stage === "closed" || b.stop) await leads.cancelPlanned(l._id, b.stop ? "Do not contact" : "Lead closed");
  try { res.json({ lead: view(await leads.patch(l._id, set)) }); } catch (e) { throw e.code === 11000 ? fail("This e-mail or number belongs to another lead.", 409) : e; }
}));
router.delete("/leads/:id", wrap(async (req, res) => { await remove([await leads.mine(req.user, req.params.id)]); res.json({ success: true }); }));

// ---------------- writing ----------------
const cleanSubject = (v) => c.text(v, 200);
const cleanBody = (v) => String(v || "").replace(/\r/g, "").trim().slice(0, 10000);
/** Drafts for many leads: each one gets its own text and waits for approval. */
router.post("/drafts", wrap(async (req, res) => {
  const subject = cleanSubject(req.body?.subject), body = cleanBody(req.body?.body), want = ids(req.body?.leadIds);
  if (!subject || !body) throw fail("Enter a subject and a text.");
  if (!want.length) throw fail("Choose at least one lead.");
  const s = await settings.get(), messages = await col("messages");
  const list = await (await col("leads")).find({ _id: { $in: want }, ...leads.seen(req.user) }).toArray();
  const skipped = {}; let made = 0;
  const skip = (why) => { skipped[why] = (skipped[why] || 0) + 1; };
  const busy = new Set((await messages.find({ leadId: { $in: want }, channel: "email", status: { $in: ["draft", "approved", "sending"] } }).project({ leadId: 1 }).toArray()).map((m) => m.leadId));
  const wrote = new Set((await messages.find({ leadId: { $in: want }, channel: "email", dir: "out", status: "sent" }).project({ leadId: 1 }).toArray()).map((m) => m.leadId));
  for (const l of list) {
    const to = l.emails.find((e) => e !== l.badEmail);
    if (!to) { skip("no e-mail address"); continue; }
    if (l.stop) { skip("do not contact"); continue; }
    if (busy.has(l._id)) { skip("already has a planned e-mail"); continue; }
    if (!l.allowed && wrote.has(l._id)) { skip("was already written to"); continue; } // nobody new gets round after round
    await messages.insertOne({ _id: newId(), leadId: l._id, owner: l.owner, channel: "email", dir: "out", kind: wrote.has(l._id) ? "more" : "first", status: "draft", to, subject: fill(subject, l, s), body: fill(body, l, s), at: now(), by: req.user.id, byName: req.user.username });
    made++;
  }
  res.status(201).json({ made, skipped });
}));

router.get("/queue", wrap(async (req, res) => {
  const s = await settings.get(), seen = leads.seen(req.user), messages = await col("messages");
  const get = (status, sort, limit) => messages.aggregate([{ $match: { ...seen, status } }, { $sort: sort }, { $limit: limit }, { $lookup: { from: "desk_leads", localField: "leadId", foreignField: "_id", as: "l" } }]).toArray();
  const [drafts, planned, failed, meta] = await Promise.all([get("draft", { at: 1 }, 200), get({ $in: ["approved", "sending"] }, { approvedAt: 1 }, 200), get("failed", { at: -1 }, 20), require("../db").getMeta("queue")]);
  const out = (m) => { const l = m.l[0]; const { l: _, ...x } = m; return { ...msg(x), lead: l ? { id: l._id, name: l.name, company: l.company, city: l.city, allowed: l.allowed } : null, open: m.channel === "email" ? missing(`${m.subject}\n${m.body}`, s) : [] }; };
  const total = await messages.countDocuments({ ...seen, status: "draft" });
  res.json({ drafts: drafts.map(out), draftTotal: total, planned: planned.map(out), failed: failed.map(out), today: await worker.today(), limits: { perAccount: s.perAccount, allowed: s.allowedPerDay }, paused: s.paused, hours: [s.startHour, s.endHour], open: worker.inHours(s, Date.now()), nextAt: (meta && meta.nextAt) || null, gmail: await require("../services/gmail").status(), reminder: s.reminderOn ? s.reminderDays : null });
}));
const planned = async (req, id) => { const m = await (await col("messages")).findOne({ _id: String(id), ...leads.seen(req.user), status: { $in: ["draft", "approved"] } }); if (!m) throw fail("This message is already sent or removed. Reload the page.", 404); return m; };
router.patch("/messages/:id", wrap(async (req, res) => {
  const m = await planned(req, req.params.id), subject = cleanSubject(req.body?.subject ?? m.subject), body = cleanBody(req.body?.body ?? m.body);
  if (m.channel !== "email") throw fail("A WhatsApp template cannot be changed here.");
  if (!subject || !body) throw fail("Enter a subject and a text.");
  const r = await (await col("messages")).updateOne({ _id: m._id, status: { $in: ["draft", "approved"] } }, { $set: { subject, body, edited: true } });
  if (!r.matchedCount) throw fail("This message was sent just now.", 409);
  res.json({ open: missing(`${subject}\n${body}`, await settings.get()) });
}));
router.post("/messages/approve", wrap(async (req, res) => {
  const s = await settings.get(), messages = await col("messages");
  const list = await messages.find({ _id: { $in: ids(req.body?.ids) }, ...leads.seen(req.user), status: "draft" }).toArray();
  let ok = 0, open = 0;
  for (const m of list) {
    if (missing(`${m.subject}\n${m.body}`, s).length) { open++; continue; }
    ok += (await messages.updateOne({ _id: m._id, status: "draft" }, { $set: { status: "approved", approvedAt: now(), approvedBy: req.user.username } })).modifiedCount;
  }
  res.json({ approved: ok, open });
}));
router.delete("/messages/:id", wrap(async (req, res) => {
  const m = await planned(req, req.params.id);
  if (m.status === "draft") await (await col("messages")).deleteOne({ _id: m._id, status: "draft" });
  else await (await col("messages")).updateOne({ _id: m._id, status: "approved" }, { $set: { status: "cancelled", error: `Stopped by ${req.user.username}` } });
  res.json({ success: true });
}));

/** From the open lead: an answer goes out at once, a first / further e-mail joins the queue. */
router.post("/leads/:id/send", wrap(async (req, res) => {
  const l = await leads.mine(req.user, req.params.id), s = await settings.get(), messages = await col("messages");
  const body = fill(cleanBody(req.body?.body), l, s, { keepButton: req.body?.channel === "email" });
  if (!body) throw fail("Enter a text.");
  if (l.stop) throw fail("This lead does not want to be contacted.");
  if (req.body.channel === "whatsapp" && !config.wa.on) throw fail("WhatsApp is switched off.");
  const base = { _id: newId(), leadId: l._id, owner: l.owner, dir: "out", body, at: now(), by: req.user.id, byName: req.user.username };
  if (req.body.channel === "whatsapp") {
    const from = await messages.findOne({ leadId: l._id, channel: "whatsapp", dir: "in", api: true }, { sort: { at: -1 } });
    if (!wa.ready() || !(await wa.windowOpen(l._id)) || !from?.from) throw fail("Use the button \"Open WhatsApp\". The tool itself may answer only within 24 hours after the lead's message.");
    if (missing(body, s).length) throw fail(`Fill in ${missing(body, s).join(", ")} first.`);
    let waId; try { waId = await wa.sendText(from.from, body); } catch (e) { throw fail(`WhatsApp: ${e.message}`, 502); }
    await messages.insertOne({ ...base, channel: "whatsapp", kind: "reply", status: "sent", waId, api: true, to: from.from });
    await leads.wasSent(l, "whatsapp", now(), "reply", body);
    return res.json({ status: "sent" });
  }
  const to = l.emails.includes(req.body.to) ? req.body.to : l.emails.find((e) => e !== l.badEmail);
  if (!to) throw fail("This lead has no working e-mail address.");
  const last = await messages.findOne({ leadId: l._id, channel: "email", kind: { $nin: ["bounce", "auto"] }, threadId: { $type: "string" } }, { sort: { at: -1 } });
  const subject = fill(cleanSubject(req.body.subject), l, s) || (last ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`) : "");
  if (!subject) throw fail("Enter a subject.");
  const open = missing(`${subject}\n${body}`, s);
  if (open.length) throw fail(`Fill in ${open.join(", ")} first.`);
  if (l.stage === "replied" && last) {
    if (!(await require("../services/gmail").status()).connected) throw fail("Gmail is not connected. Ask the admin to add the account under Gmail accounts.");
    const m = { ...base, channel: "email", kind: "reply", status: "sending", claimedAt: now(), to, subject };
    await messages.insertOne(m);
    const r = await worker.deliver(m, l, s);
    if (r === "sent") return res.json({ status: "sent" });
    const why = (await messages.findOne({ _id: m._id })).error;
    if (r === "later") await messages.deleteOne({ _id: m._id });
    throw fail(`Not sent: ${why}`, 502);
  }
  if (await messages.findOne({ leadId: l._id, channel: "email", status: { $in: ["approved", "sending"] } })) throw fail("An e-mail to this lead is already in line.", 409);
  await messages.deleteMany({ leadId: l._id, channel: "email", status: "draft" });
  await messages.insertOne({ ...base, channel: "email", kind: last ? "more" : "first", status: "approved", approvedAt: now(), approvedBy: req.user.username, to, subject });
  res.json({ status: "planned" });
}));

/** Things that happened outside: WhatsApp sent by hand, an answer on the phone ... */
router.post("/leads/:id/log", wrap(async (req, res) => {
  const l = await leads.mine(req.user, req.params.id), b = req.body || {}, body = cleanBody(b.body);
  if (!["phone", ...(config.wa.on ? ["whatsapp"] : [])].includes(b.channel) || !["in", "out"].includes(b.dir)) throw fail("Unknown kind of message");
  if (!body) throw fail("Enter what was said.");
  if (b.dir === "out" && l.stop) throw fail("This lead does not want to be contacted.");
  const at = now();
  if (b.dir === "in") await leads.gotReply(l, { text: body, channel: b.channel, at }); else await leads.wasSent(l, b.channel, at, "manual", body);
  if (b.dir === "in") await (await col("leads")).updateOne({ _id: l._id }, { $set: { unread: false } }); // typed in by himself
  await (await col("messages")).insertOne({ _id: newId(), leadId: l._id, owner: l.owner, channel: b.channel, dir: b.dir, kind: "manual", status: b.dir === "in" ? "received" : "sent", body, at, day: b.dir === "out" ? worker.dayOf(Date.now()) : undefined, bucket: b.dir === "out" ? "manual" : undefined, by: req.user.id, byName: req.user.username });
  res.json({ success: true });
}));

// ---------------- WhatsApp ----------------
router.use("/whatsapp", (req, res, next) => (config.wa.on ? next() : res.status(404).json({ error: "WhatsApp is switched off." })));
/** Leads for the one-click list: a mobile number, nothing sent on WhatsApp yet. */
router.get("/whatsapp/list", wrap(async (req, res) => {
  const seen = leads.seen(req.user), messages = await col("messages");
  const done = await messages.distinct("leadId", { ...seen, channel: "whatsapp", dir: "out", status: { $in: ["sent", "approved", "sending"] } });
  const list = (await (await col("leads")).find({ ...seen, _id: { $nin: done }, stop: false, stage: { $in: ["new", "waiting"] }, "phones.0": { $exists: true } }).sort({ createdAt: 1 }).limit(500).toArray()).filter((l) => l.phones.some(c.isMobile));
  const mineToday = await messages.countDocuments({ ...seen, day: worker.dayOf(Date.now()), channel: "whatsapp", bucket: "manual", by: req.user.id });
  const allowed = (await (await col("leads")).find({ ...seen, allowed: true, stop: false }).toArray()).filter((l) => l.phones.some(c.isMobile));
  res.json({ leads: list.slice(0, 200).map(view), total: list.length, today: mineToday, api: wa.ready(), hook: wa.hookReady(), allowed: allowed.length, auto: req.user.role === "admin" ? { ...(await waauto.get()), waiting: await messages.countDocuments({ channel: "whatsapp", auto: true, status: "approved" }) } : null });
}));
router.post("/whatsapp/auto", wrap(async (req, res) => {
  if (req.user.role !== "admin") throw fail("Only the admin can switch this.", 403);
  try { res.json({ auto: await waauto.save(req.body || {}) }); } catch (e) { throw e.bad ? fail(e.message) : e; }
}));
/** Official API, approved template, only for leads that agreed. */
router.post("/whatsapp/campaign", wrap(async (req, res) => {
  if (!wa.ready()) throw fail("The WhatsApp API is not connected.");
  const name = String(req.body?.name || "").trim(), lang = String(req.body?.lang || "en").trim(), params = (Array.isArray(req.body?.params) ? req.body.params : []).map((p) => c.text(p, 300)).filter(Boolean).slice(0, 10);
  if (!/^[a-z0-9_]{1,512}$/.test(name) || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(lang)) throw fail("Enter the template name (small letters, _) and the language, e.g. en or hi.");
  const s = await settings.get(), messages = await col("messages"), seen = leads.seen(req.user);
  const had = new Set(await messages.distinct("leadId", { ...seen, "waTemplate.name": name, status: { $in: ["approved", "sending", "sent"] } }));
  let made = 0, open = 0;
  for (const l of await (await col("leads")).find({ ...seen, allowed: true, stop: false }).toArray()) {
    const to = l.phones.find(c.isMobile), filled = params.map((p) => fill(p, l, s, { keepButton: false }));
    if (!to || had.has(l._id)) continue;
    if (filled.some((p) => missing(p, s).length)) { open++; continue; }
    await messages.insertOne({ _id: newId(), leadId: l._id, owner: l.owner, channel: "whatsapp", dir: "out", kind: "more", status: "approved", approvedAt: now(), approvedBy: req.user.username, to, subject: "", body: `Template "${name}"${filled.length ? `: ${filled.join(" | ")}` : ""}`, waTemplate: { name, lang, params: filled }, at: now(), by: req.user.id, byName: req.user.username });
    made++;
  }
  res.json({ made, open });
}));

// ---------------- templates ----------------
router.get("/templates", wrap(async (req, res) => {
  const t = await col("templates");
  if (!(await t.countDocuments({}, { limit: 1 }))) await t.insertMany([
    { _id: "start-mail", channel: "email", name: "First e-mail", subject: "{first_name}, a question about {company}", body: "Hello {first_name},\n\nI would like to talk to you about {company}.\n\nMay I send you the details? A short yes or no is enough.\n\n{sender}", by: "admin", at: now() },
    { _id: "start-wa", channel: "whatsapp", name: "First WhatsApp", subject: "", body: "Hello {first_name}, this is {sender}. I would like to talk to you about {company}. May I send you the details here?", by: "admin", at: now() }]).catch(() => {});
  res.json({ templates: (await t.find(config.wa.on ? {} : { channel: "email" }).sort({ at: 1 }).toArray()).map(({ _id, ...x }) => ({ id: _id, ...x, mine: req.user.role === "admin" || x.by === req.user.id })) });
}));
router.post("/templates", wrap(async (req, res) => {
  const b = req.body || {}, t = await col("templates"), doc = { channel: config.wa.on && b.channel === "whatsapp" ? "whatsapp" : "email", name: c.text(b.name, 60), subject: cleanSubject(b.subject), body: cleanBody(b.body) };
  if (!doc.name || !doc.body || (doc.channel === "email" && !doc.subject)) throw fail("Enter a name, a subject and a text.");
  if (b.id) {
    const r = await t.updateOne({ _id: String(b.id), ...(req.user.role === "admin" ? {} : { by: req.user.id }) }, { $set: doc });
    if (!r.matchedCount) throw fail("Only the admin or the person who made this template can change it.", 403);
  } else await t.insertOne({ _id: newId(), ...doc, by: req.user.id, at: now() });
  res.json({ success: true });
}));
router.delete("/templates/:id", wrap(async (req, res) => {
  const r = await (await col("templates")).deleteOne({ _id: String(req.params.id), ...(req.user.role === "admin" ? {} : { by: req.user.id }) });
  if (!r.deletedCount) throw fail("Only the admin or the person who made this template can delete it.", 403);
  res.json({ success: true });
}));
router.post("/sync", wrap(async (req, res) => { try { res.json(await require("../services/sync").syncReplies()); } catch (e) { throw fail(e.message, 502); } }));
module.exports = router;
