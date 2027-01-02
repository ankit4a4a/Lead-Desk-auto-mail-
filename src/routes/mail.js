const express = require("express");
const { col, getMeta, setMeta } = require("../db");
const leads = require("../services/leads");
const mailing = require("../services/mailing");
const settings = require("../services/settings");
const gmail = require("../services/gmail");
const mailboxes = require("../services/mailboxes");
const worker = require("../services/worker");
const stats = require("../services/stats");
const c = require("../services/contacts");
const { render } = require("../services/fill");
const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const { fail } = leads;
const SAMPLE = { _id: "sample", ref: "ABCDEF", name: "Neha Rao", company: "Rao Foods", city: "Pune" };
const sampleOf = async (user) => (await (await col("leads")).findOne({ ...leads.seen(user), stage: "new", stop: false, "emails.0": { $exists: true } }, { sort: { createdAt: 1 } })) || SAMPLE;

router.get("/dash", wrap(async (req, res) => {
  const seen = leads.seen(req.user), all = await col("leads"), msgs = await col("messages"), s = await settings.get();
  const [stages, unread, line, ready, latest, today, g, mail, total] = await Promise.all([
    all.aggregate([{ $match: seen }, { $group: { _id: "$stage", n: { $sum: 1 } } }]).toArray(), all.countDocuments({ ...seen, unread: true }),
    msgs.find({ ...seen, channel: "email", status: { $in: ["approved", "sending"] } }).project({ leadId: 1, campaign: 1, kind: 1 }).toArray(), mailing.ready(req.user),
    all.find({ ...seen, stage: "replied" }).sort({ unread: -1, lastInAt: -1 }).limit(5).toArray(), worker.today(), gmail.status(), mailing.message(req.user), stats.overview(req.user)]);
  const n = Object.fromEntries(stages.map((r) => [r._id, r.n]));
  const inLine = line.filter((m) => m.campaign).length;
  const lineAllowed = inLine ? await all.countDocuments({ _id: { $in: line.filter((m) => m.campaign).map((m) => m.leadId) }, allowed: true }) : 0;
  const boxes = (await mailboxes.list()).filter((b) => mailboxes.connected(b) && b.on), pauses = boxes.map((b) => b.nextAt || 0);
  res.json({
    counts: { unsent: n.new || 0, sent: (n.waiting || 0) + (n.closed || 0), waiting: n.waiting || 0, closed: n.closed || 0, replied: n.replied || 0, failed: n.failed || 0 }, unread, ready: ready.length, inLine, lineAllowed, sentToday: total.days.at(-1).sent, stats: total,
    limits: { perAccount: s.perAccount, accounts: boxes.length, total: boxes.length * s.perAccount, used: boxes.reduce((a, b) => a + Math.min(s.perAccount, today.byBox[b._id] || 0), 0), whatsapp: s.allowedPerDay }, gap: [s.gapMinSec, s.gapMaxSec], hours: [s.startHour, s.endHour], open: worker.inHours(s, Date.now()), paused: s.paused, nextAt: pauses.length ? Math.min(...pauses) || null : null,
    local: require("../config").isLocal, reminder: { on: s.reminderOn, days: s.reminderDays }, closeDays: s.closeDays, stopLink: s.stopLink, signature: s.signature, footer: s.footer, senderName: s.senderName, waNumber: s.waNumber,
    gmail: { ready: g.ready, connected: g.connected, email: g.email, count: g.count, problem: g.problem }, message: mail,
    latest: latest.map((l) => ({ id: l._id, name: l.name, company: l.company, text: l.lastText, at: l.lastInAt, unread: l.unread })),
  });
}));
router.put("/mail", wrap(async (req, res) => {
  const b = req.body || {};
  // the name first: the texts that wait in the line are written with it
  if (req.user.role === "admin") await settings.save({ ...(b.senderName === undefined ? {} : { senderName: c.text(b.senderName, 60) }), ...(b.paused === undefined ? {} : { paused: b.paused }), ...(b.reminderOn === undefined ? {} : { reminderOn: b.reminderOn }) });
  if (b.subject === undefined && b.body === undefined && b.auto === undefined && b.senderName === undefined) return res.json({ success: true });
  const before = await mailing.message(req.user);
  if (!before.saved && b.subject === undefined && b.body === undefined) return b.auto ? Promise.reject(fail("Write your e-mail first.")) : res.json({ success: true });
  const message = await mailing.save(req.user, b);
  let planned = 0;
  if (b.auto === true && !before.auto) planned = (await mailing.sendAll(req.user)).planned;
  // the switch on the dashboard: off also empties the line, so nothing goes out by itself any more
  const cancelled = b.auto === false && b.takeBack === true ? await mailing.cancel(req.user) : 0;
  res.json({ message, planned, cancelled });
}));
router.post("/mail/preview", wrap(async (req, res) => {
  const s = await settings.get(), l = await sampleOf(req.user), m = mailing.compose({ subject: req.body?.subject || "", body: req.body?.body || "" }, l, { ...s, senderName: c.text(req.body?.senderName, 60) || s.senderName });
  res.json({ to: l.name || l.company, email: (l.emails || ["neha@example.com"])[0], ...m, signature: s.signature });
}));
/** To your own address, at once. Not a lead, not in any list. */
router.post("/mail/test", wrap(async (req, res) => {
  const to = c.email(req.body?.to);
  if (!to) throw fail("Enter a valid e-mail address.");
  const g = await gmail.status(); if (!g.connected) throw fail("Add a Gmail account first, under Gmail accounts.");
  const day = worker.dayOf(Date.now()), t = (await getMeta("tests")) || {}, n = t.day === day ? t.n : 0;
  if (n >= 20) throw fail("20 test e-mails today are enough. Try again tomorrow.");
  const s = await settings.get(), l = await sampleOf(req.user), m = mailing.compose({ subject: req.body?.subject || "", body: req.body?.body || "" }, l, s);
  if (!m.subject.trim() || !m.body.trim()) throw fail("The e-mail needs a subject and a text.");
  await setMeta("tests", { day, n: n + 1 });
  const test = render(m.body, l, s, "");
  if (!s.stopLink && !/\{whatsapp\}/i.test(m.body)) delete test.html;
  try { await gmail.send(g.email, { to, name: s.senderName, subject: `[Test] ${m.subject}`, ...test }); } catch (e) { throw fail(`Not sent: ${e.message}`, 502); }
  res.json({ to });
}));
router.post("/send-all", wrap(async (req, res) => {
  if (!(await gmail.status()).connected) throw fail("Add a Gmail account first, under Gmail accounts.");
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === "string").slice(0, 5000) : null;
  res.json(await mailing.sendAll(req.user, ids));
}));
router.post("/send-all/cancel", wrap(async (req, res) => res.json({ cancelled: await mailing.cancel(req.user) })));
module.exports = router;
