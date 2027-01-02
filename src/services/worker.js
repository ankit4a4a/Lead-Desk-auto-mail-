/** The automatic part: sends approved messages one by one, reminds once, closes quiet leads, fetches answers. */
const crypto = require("crypto");
const config = require("../config");
const { col, newId, getMeta, setMeta, lease, safeMessage } = require("../db");
const settings = require("./settings");
const gmail = require("./gmail");
const mailboxes = require("./mailboxes");
const wa = require("./whatsapp");
const leads = require("./leads");
const { missing, render } = require("./fill");
const mailing = require("./mailing");
const rewrite = require("./rewrite");
const waauto = require("./waauto");
const { syncReplies } = require("./sync");
const domain = require("./domain");
const ME = crypto.randomBytes(8).toString("hex");
const iso = (t) => new Date(t).toISOString();

const clock = (t) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" }).formatToParts(new Date(t)).map((p) => [p.type, p.value]));
const dayOf = (t) => { const c = clock(t); return `${c.year}-${c.month}-${c.day}`; };
const inHours = (s, t) => { const h = Number(clock(t).hour); return h >= s.startHour && h < s.endHour; };

/** Link that stops all messages to this lead. Needs an address that is reachable from outside. */
async function stopUrl(lead) { return config.isLocal ? null : `${config.publicUrl}/stop/${lead._id}.${await stopKey(lead._id)}`; }
async function stopKey(id) { return crypto.createHmac("sha256", await require("../db").secret()).update(`stop:${id}`).digest("base64url").slice(0, 24); }

async function today(now = Date.now()) {
  const byBox = await mailboxes.sentOn(dayOf(now));
  return { email: Object.values(byBox).reduce((a, n) => a + n, 0), byBox, whatsapp: await (await col("messages")).countDocuments({ day: dayOf(now), channel: "whatsapp" }) };
}

/** Why a planned message may not go out any more, or null. */
function blocked(m, lead) {
  if (!lead) return "The lead was deleted";
  if (lead.stop) return "Do not contact";
  if (m.kind !== "reply" && lead.lastInAt && lead.lastInAt > m.at) return "The lead replied";
  if (m.channel === "email" && lead.badEmail && lead.badEmail === m.to) return "The address does not work";
  if (m.channel === "whatsapp" && !lead.allowed) return "The lead has not agreed to WhatsApp messages";
  return null;
}

/** Sends ONE e-mail that was claimed (status "sending"). */
async function deliver(m, lead, s) {
  const messages = await col("messages");
  let box = m.mailbox || null;
  const done = async (r, at = iso(Date.now())) => {
    await messages.updateOne({ _id: m._id }, { $set: { status: "sent", ...r, at, error: null } });
    await leads.wasSent(lead, m.channel, at, m.kind, m.body);
    return "sent";
  };
  try {
    if (m.channel === "whatsapp") return await done({ waId: await wa.sendTemplate(m.to, m.waTemplate.name, m.waTemplate.lang, m.waTemplate.params), api: true });
    // "Send to all" e-mails can be worded anew by the AI, unless somebody edited this one by hand
    let reworded = false;
    if (m.campaign && m.kind === "first" && !m.edited) {
      const own = (await getMeta(`mail-${m.by}`)) || (await getMeta("mail-admin"));
      const t = own && (await rewrite.template(m.by, { subject: own.subject, body: own.body }));
      if (t) {
        m = { ...m, ...mailing.compose(t, lead, s) };
        await messages.updateOne({ _id: m._id }, { $set: { subject: m.subject, body: m.body } });
        reworded = true;
      }
    }
    const url = m.kind === "reply" || !s.stopLink ? null : await stopUrl(lead);
    const out = render(m.body, lead, m.kind === "reply" ? { ...s, signature: "" } : s, url, { foot: m.kind !== "reply" });
    if (!url && !/\{whatsapp\}/i.test(m.body)) delete out.html; // like a mail written by hand
    if (!box) { // an answer typed by hand: the account of the conversation
      box = (m.kind !== "first" && (await mailboxes.ofLead(lead._id))) || ((await mailboxes.list()).find(mailboxes.connected) || {})._id;
      if (!box) throw new gmail.GmailError("Gmail is not connected", { login: true });
      await messages.updateOne({ _id: m._id }, { $set: { mailbox: box, day: dayOf(Date.now()) } });
    }
    // an answer / reminder stays in the same conversation
    const last = m.kind === "first" ? null : await messages.findOne({ leadId: lead._id, channel: "email", threadId: { $type: "string" }, kind: { $nin: ["bounce", "auto"] }, ...(m.kind === "reminder" ? { to: m.to } : {}) }, { sort: { at: -1 } });
    const sent = await done(await gmail.send(box, { to: m.to, name: s.senderName, subject: m.subject, ...out, stopUrl: url, ...(last ? { threadId: last.threadId, inReplyTo: last.rfcId } : {}) }));
    if (reworded) await rewrite.used(m.by);
    return sent;
  } catch (e) {
    // 401, 403, 429: Google refuses the account, not this address. Nothing went out, the lead keeps its place.
    if (e.login || e.before || (m.channel === "email" && [401, 403, 429].includes(e.status))) {
      await messages.updateOne({ _id: m._id }, { $set: { status: "approved", error: e.message }, $unset: { day: "", bucket: "", mailbox: "" } });
      if (!e.login && box) await mailboxes.set(box, { nextAt: Date.now() + (e.before ? 5 : 60) * 60000, rest: e.message }); // the others go on
      if (!e.login && !box) await setMeta("queue", { nextAt: Date.now() + (e.before ? 5 : 60) * 60000 });
      return "later";
    }
    if (m.channel === "whatsapp" && ([401, 403].includes(e.status) || e.code === 190 || (e.code >= 132000 && e.code < 133000))) { // keys or template are wrong
      await messages.updateOne({ _id: m._id }, { $set: { status: m.auto ? "cancelled" : "failed", error: e.message } });
      await waauto.fail(e.message);
      return "failed";
    }
    // no clear answer: it may have been sent. Never send it a second time by itself.
    await messages.updateOne({ _id: m._id }, { $set: { status: "failed", error: e.unsure ? "Not sure if it was sent. Check the Sent folder before you try again." : e.message } });
    if (!e.unsure && m.channel === "email" && lead.stage === "new") await leads.patch(lead._id, { stage: "failed" });
    return "failed";
  }
}

async function deadAddress(m, lead) {
  const messages = await col("messages");
  await messages.updateOne({ _id: m._id, status: "approved" }, { $set: { status: "failed", error: "Not sent: this address does not exist (its domain takes no e-mail)" } });
  const other = await messages.findOne({ leadId: lead._id, channel: "email", dir: "out", to: { $ne: m.to }, status: { $in: ["approved", "sending", "sent"] } });
  await leads.patch(lead._id, { badEmail: m.to, ...(other || lead.stage !== "new" ? {} : { stage: "failed" }) });
}

async function sendNext(now = Date.now()) {
  const s = await settings.get(), messages = await col("messages"), leadsCol = await col("leads");
  // the server stopped in the middle of a sending
  await messages.updateMany({ status: "sending", claimedAt: { $lt: iso(now - 5 * 60000) } }, { $set: { status: "failed", error: "Not sure if it was sent. Check the Sent folder before you try again." } });
  if (s.paused || !inHours(s, now)) return null;
  const waDue = wa.ready() && !(((await getMeta("queue")) || {}).nextAt > now);
  const all = await mailboxes.list(), used = await today(now), sent = (b) => used.byBox[b._id] || 0;
  // accounts that may send right now, the one with the fewest e-mails today first
  const free = all.filter((b) => mailboxes.connected(b) && b.on && !(b.nextAt > now) && sent(b) < s.perAccount).sort((a, b) => sent(a) - sent(b));
  const ways = [];
  if (waDue) ways.push({ channel: "whatsapp" });
  if (free.length) ways.push({ channel: "email" });
  if (!ways.length) return null;
  // single e-mails and reminders first, then the long line of "Send to all"
  const waiting = await messages.find({ status: "approved", $or: ways }).sort({ campaign: 1, approvedAt: 1 }).limit(5000).toArray();
  let looked = 0;
  for (const m of waiting) {
    const lead = await leadsCol.findOne({ _id: m.leadId }), no = blocked(m, lead);
    if (no) { await messages.updateOne({ _id: m._id, status: "approved" }, { $set: { status: "cancelled", error: no } }); continue; }
    const bucket = lead.allowed ? "allowed" : "cold";
    if (m.channel === "whatsapp" && used.whatsapp >= s.allowedPerDay) continue;
    let box = null;
    if (m.channel === "email") {
      // all e-mails of one lead come from the same account
      let own = await mailboxes.ofLead(lead._id);
      if (m.kind === "first" && !all.some((b) => b._id === own)) own = null;
      box = own ? free.find((b) => b._id === own) : free[0];
      if (!box) {
        if (own && !all.some((b) => b._id === own)) await messages.updateOne({ _id: m._id, status: "approved" }, { $set: { status: "cancelled", error: `${own} was removed` } });
        continue; // that account is full, paused or waiting
      }
      // an address whose domain takes no mail would only come back, and returned mails hurt the account
      if (m.kind === "first") {
        if (++looked > 20) return null; // the rest in the next round
        if (!(await domain.takesMail(m.to))) { await deadAddress(m, lead); continue; }
      }
    }
    const mine = await messages.findOneAndUpdate({ _id: m._id, status: "approved" }, { $set: { status: "sending", claimedAt: iso(Date.now()), day: dayOf(now), bucket, ...(box ? { mailbox: box._id } : {}) } }, { returnDocument: "after" });
    if (!mine) continue;
    const r = await deliver(mine, lead, s);
    // the pause of the Sending rules; people who agreed: never longer than half a minute. Every account has its own pause.
    if (r !== "later") {
      const gap = s.gapMinSec + Math.random() * (s.gapMaxSec - s.gapMinSec);
      const nextAt = now + (bucket === "allowed" ? Math.min(gap, 15 + Math.random() * 20) : gap) * 1000;
      if (box) await mailboxes.set(box._id, { nextAt, rest: null }); else await setMeta("queue", { nextAt });
    }
    return r;
  }
  return null;
}

/** One reminder, once, only when the first e-mail got no answer. */
async function remind(now = Date.now()) {
  const s = await settings.get(), messages = await col("messages"), leadsCol = await col("leads");
  let n = 0;
  if (s.reminderOn && s.reminderBody.trim()) {
    const list = await leadsCol.find({ stage: "waiting", stop: false, reminders: 0, lastChannel: "email", lastOutAt: { $lt: iso(now - s.reminderDays * 86400000) } }).limit(200).toArray();
    for (const l of list) {
      if (await messages.findOne({ leadId: l._id, status: { $in: ["approved", "sending"] } })) continue;
      const first = await messages.findOne({ leadId: l._id, channel: "email", kind: "first", status: "sent", ...(l.badEmail ? { to: { $ne: l.badEmail } } : {}) }, { sort: { at: -1 } });
      const body = mailing.write(s.reminderBody, l, s);
      if (!first || missing(body, s).length) { await leads.patch(l._id, { reminders: 1 }); continue; }
      await messages.insertOne({ _id: newId(), leadId: l._id, owner: l.owner, channel: "email", dir: "out", kind: "reminder", status: "approved", to: first.to, subject: /^re:/i.test(first.subject) ? first.subject : `Re: ${first.subject}`, body, at: iso(now), approvedAt: iso(now), byName: "automatic" });
      n++;
    }
  }
  return n;
}
async function closeQuiet(now = Date.now()) {
  const s = await settings.get(), messages = await col("messages"), leadsCol = await col("leads");
  let n = 0;
  for (const l of await leadsCol.find({ stage: "waiting", lastOutAt: { $lt: iso(now - s.closeDays * 86400000) } }).limit(500).toArray()) {
    if (await messages.findOne({ leadId: l._id, status: { $in: ["approved", "sending"] } })) continue;
    await leads.patch(l._id, { stage: "closed" }); n++;
  }
  return n;
}

let lastError = "", timer = null, busy = false, lastSync = 0, lastDaily = 0;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    if (!(await lease("worker", ME, 90000))) return;
    if (Date.now() - lastSync > 90000) { lastSync = Date.now(); await syncReplies().catch((e) => { if (!e.login) console.error("Replies could not be fetched:", safeMessage(e)); }); }
    if (Date.now() - lastDaily > 600000) { lastDaily = Date.now(); await remind(); await closeQuiet(); }
    if (config.wa.on) await waauto.plan();
    else await (await col("messages")).updateMany({ channel: "whatsapp", status: "approved" }, { $set: { status: "cancelled", error: "WhatsApp is switched off" } });
    // with short pauses several accounts can be due at once
    for (const end = Date.now() + 40000; Date.now() < end && timer && (await sendNext());) { /* the next one */ }
  } catch (e) { const m = safeMessage(e); if (m !== lastError) console.error("Worker:", m); lastError = m; } finally { busy = false; }
}
const start = () => { if (config.worker && !timer) { timer = setInterval(tick, 5000); timer.unref(); tick(); } };
const stopWorker = async () => { clearInterval(timer); timer = null; while (busy) await new Promise((r) => setTimeout(r, 100)); };
module.exports = { start, stopWorker, sendNext, remind, closeQuiet, deliver, blocked, today, stopKey, dayOf, inHours };
