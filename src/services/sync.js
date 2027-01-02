/** Finds the answers: same Gmail thread first, then the sender's address. Mails that belong to no lead are not stored. */
const { col, newId } = require("../db");
const gmail = require("./gmail");
const mailboxes = require("./mailboxes");
const leads = require("./leads");
const looked = new Set(); // mails without a lead: only From was read, not looked at again
let running = null;

const isBounce = (from, h) => /^(?:mailer-daemon|postmaster)@/i.test(from) || Boolean(h("x-failed-recipients"));
const DAY = 86400000;
/** Why a mail came back: our own limit, refused as spam, or (else) a dead address. */
function bounceKind(text) {
  if (/reached a limit for sending|sending limit|\b5\.4\.5\b/i.test(text)) return "limit";
  if (/address not found|couldn'?t be found|does(?:n'?t| not) exist|no such user|user unknown|\b5\.1\.\d+\b/i.test(text)) return "address";
  return /message blocked|has been blocked|likely (?:spam|unsolicited)|unsolicited|\b5\.7\.\d+\b/i.test(text) ? "spam" : "address";
}
const isAuto = (h) => (h("auto-submitted") && !/^no$/i.test(h("auto-submitted").trim())) || h("x-autoreply") || h("x-autorespond") || /auto_reply/i.test(h("precedence")) || /^\s*(?:automatic reply|auto(?:matic)?[- ]?(?:reply|response)|out of (?:the )?office|abwesen)/i.test(h("subject"));

async function one(item, me) {
  const mark = `${me}:${item.id}`;
  const messages = await col("messages"), leadsCol = await col("leads");
  if (await messages.findOne({ gmailId: item.id }, { projection: { _id: 1 } })) return null;
  const ours = await messages.findOne({ threadId: item.threadId, dir: "out" }, { sort: { at: -1 } });
  let lead = ours ? await leadsCol.findOne({ _id: ours.leadId }) : null;
  if (!lead) {
    const from = gmail.addressOf(gmail.headerOf(await gmail.call(me, `/messages/${item.id}?format=metadata&metadataHeaders=From`), "from"));
    if (from && from !== me) lead = await leadsCol.findOne({ keys: `e:${from}` });
    if (!lead) { looked.add(mark); return null; }
  }
  const m = await gmail.call(me, `/messages/${item.id}?format=full`);
  if ((m.labelIds || []).includes("DRAFT")) return null;
  const h = (n) => gmail.headerOf(m, n);
  const from = gmail.addressOf(h("from")), at = new Date(Number(m.internalDate) || Date.now()).toISOString(), full = gmail.bodyOf(m.payload);
  const doc = { _id: newId(), leadId: lead._id, owner: lead.owner, channel: "email", mailbox: me, gmailId: m.id, threadId: m.threadId, rfcId: h("message-id") || null, subject: h("subject").slice(0, 300), from, at };
  const add = (x) => messages.insertOne({ ...doc, ...x }).catch((e) => { if (e.code !== 11000) throw e; });

  if (from === me || (m.labelIds || []).includes("SENT")) { // written directly in Gmail
    if (await messages.findOne({ leadId: lead._id, status: "sending" })) return null; // our own mail, a moment before it is noted
    await leads.wasSent(lead, "email", at, "reply", gmail.newText(full));
    await add({ dir: "out", kind: "reply", status: "sent", to: gmail.addressOf(h("to")), body: gmail.newText(full).slice(0, 20000), byName: "from Gmail" });
    return null;
  }
  if (isBounce(from, h)) {
    if (/delay|temporar/i.test(h("subject")) || /Action:\s*delayed/i.test(full)) { looked.add(mark); return null; } // Google tries again by itself
    const kind = bounceKind(full);
    if (kind === "limit") { // Google's own limit: nothing is wrong with the lead, the account rests for a day
      await add({ dir: "in", kind: "bounce", status: "received", body: "Not sent: Google's sending limit for this Gmail account is reached." });
      await mailboxes.set(me, { nextAt: Date.now() + DAY, rest: "Google's sending limit is reached" });
      if (ours) await messages.updateOne({ _id: ours._id }, { $set: { status: "failed", error: "Not sent: Google's sending limit for this account was reached. Send it again tomorrow." } });
      if (lead.stage === "waiting" && !(await messages.findOne({ leadId: lead._id, dir: "out", status: "sent" }))) await leads.patch(lead._id, { stage: "new" });
      return "bounce";
    }
    if (kind === "spam") { // the address works, the text or the account was refused
      await add({ dir: "in", kind: "bounce", status: "received", body: "The receiver's server refused this e-mail as spam. The address itself may be fine. Change the text before you go on." });
      if (ours) await messages.updateOne({ _id: ours._id }, { $set: { status: "failed", error: "Refused as spam by the receiver" } });
      await messages.updateMany({ leadId: lead._id, channel: "email", ...(ours ? { to: ours.to } : {}), status: { $in: ["draft", "approved"] } }, { $set: { status: "cancelled", error: "Refused as spam by the receiver" } });
      if (lead.stage !== "replied" && !(await messages.findOne({ leadId: lead._id, channel: "email", dir: "out", status: { $in: ["approved", "sending", "sent"] } }))) await leads.patch(lead._id, { stage: "failed" });
      return "bounce";
    }
    await add({ dir: "in", kind: "bounce", status: "received", body: "The e-mail could not be delivered. The address does not exist or refuses mail." });
    if (ours) await messages.updateOne({ _id: ours._id }, { $set: { status: "failed", error: "Not delivered" } });
    // only this address is dead: the lead's other addresses still get the e-mail
    const bad = (ours && ours.to) || lead.emails[0] || null;
    await messages.updateMany({ leadId: lead._id, channel: "email", to: bad, status: { $in: ["draft", "approved"] } }, { $set: { status: "cancelled", error: "The address does not work" } });
    const other = await messages.findOne({ leadId: lead._id, channel: "email", dir: "out", to: { $ne: bad }, status: { $in: ["approved", "sending", "sent"] } });
    if (lead.stage !== "replied") await leads.patch(lead._id, { badEmail: bad, ...(other ? {} : { stage: "failed" }) });
    return "bounce";
  }
  const text = gmail.newText(full) || "(no text)";
  if (isAuto(h)) { await add({ dir: "in", kind: "auto", status: "received", body: text.slice(0, 20000) }); return "auto"; }
  await leads.gotReply(lead, { text, channel: "email", at });
  await add({ dir: "in", kind: "reply", status: "received", body: text.slice(0, 20000) });
  return "reply";
}

/** New mails of one account. */
async function read(box, count) {
  const me = box._id, start = Date.now(), items = [];
  const q = encodeURIComponent(`after:${Math.floor((box.lastSync || start) / 1000) - 600} -in:drafts -in:chats`);
  let page = "";
  for (let i = 0; i < 50; i++) { // spam too: an answer can land there
    const r = await gmail.call(me, `/messages?q=${q}&maxResults=100&includeSpamTrash=true${page ? `&pageToken=${page}` : ""}`);
    items.push(...(r.messages || []));
    if (!(page = r.nextPageToken)) break;
  }
  for (const item of items.reverse()) {
    if (looked.has(`${me}:${item.id}`)) continue;
    try { const k = await one(item, me); if (k) count[k]++; } catch (e) { if (e.status === 404) continue; throw e; } // deleted meanwhile
  }
  await mailboxes.set(me, { lastSync: start, checkedAt: new Date().toISOString() });
}
async function run() {
  const boxes = (await mailboxes.list()).filter(mailboxes.connected);
  if (!boxes.length) return { replies: 0, connected: false };
  const count = { reply: 0, bounce: 0, auto: 0 };
  let failed = null, ok = 0;
  for (const b of boxes) { try { await read(b, count); ok++; } catch (e) { failed = e; if (!e.login) console.error(`Replies of ${b._id}:`, e.message); } }
  if (!ok && failed) throw failed;
  if (looked.size > 20000) looked.clear();
  return { replies: count.reply, bounces: count.bounce, auto: count.auto, connected: true };
}
/** Two calls at the same moment (timer + Refresh button) share one run. */
const syncReplies = () => (running || (running = run().finally(() => { running = null; })));
module.exports = { syncReplies };
