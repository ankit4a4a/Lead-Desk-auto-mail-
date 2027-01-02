/** WhatsApp. Without keys: one click opens the chat. With Meta's official API: answers come in by themselves. */
const crypto = require("crypto");
const config = require("../config");
const { col, newId } = require("../db");
const leads = require("./leads");
const c = require("./contacts");
const w = config.wa;
const ready = () => Boolean(w.on && w.token && w.phoneId);
const hookReady = () => Boolean(w.verify && w.appSecret);

async function post(payload) {
  let res;
  try { res = await fetch(`${w.api}/${w.phoneId}/messages`, { method: "POST", headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", ...payload }), signal: AbortSignal.timeout(30000) }); } catch (e) { throw Object.assign(new Error("No connection to WhatsApp"), { unsure: true }); }
  const b = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(b.error?.error_data?.details || b.error?.message || `WhatsApp answered ${res.status}`), { status: res.status, code: b.error?.code, unsure: res.status >= 500 });
  return b.messages?.[0]?.id || null;
}
const sendText = (to, body) => post({ to, type: "text", text: { body, preview_url: true } });
const sendTemplate = (to, name, lang, params) => post({ to, type: "template", template: { name, language: { code: lang }, ...(params.length ? { components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] } : {}) } });
/** Free text is allowed for 24 hours after the lead's last message. */
const windowOpen = async (leadId) => Boolean(await (await col("messages")).findOne({ leadId, channel: "whatsapp", dir: "in", api: true, at: { $gt: new Date(Date.now() - 24 * 3600000).toISOString() } }));

function signed(raw, header) {
  const want = Buffer.from(`sha256=${crypto.createHmac("sha256", w.appSecret).update(raw).digest("hex")}`), got = Buffer.from(String(header || ""));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const textOf = (m) => m.text?.body || m.button?.text || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || m[m.type]?.caption || `(${m.type || "message"} - open WhatsApp to see it)`;

async function find(m, text) {
  const all = await col("leads"), ref = /\bRef ([A-Z2-9]{6})\b/.exec(text);
  return (ref && (await all.findOne({ ref: ref[1] }))) || (m.from && (await all.findOne({ keys: `p:${m.from}` }))) || (m.from_user_id && (await all.findOne({ waUser: m.from_user_id }))) || null;
}
async function incoming(m, contact, settings) {
  const messages = await col("messages");
  if (await messages.findOne({ waId: m.id }, { projection: { _id: 1 } })) return; // Meta sends some events twice
  const text = textOf(m), at = new Date(Number(m.timestamp) * 1000 || Date.now()).toISOString();
  let lead = await find(m, text);
  if (!lead) { // somebody new wrote to you
    if (!m.from) return;
    lead = await leads.create({ id: "admin", username: require("./auth").adminName(), role: "admin" }, { name: contact?.profile?.name || `+${m.from}`, phones: [m.from] }, { note: "Wrote on WhatsApp first" });
  } else if (m.from && !lead.phones.includes(m.from)) {
    await (await col("leads")).updateOne({ _id: lead._id }, { $push: { phones: m.from, keys: `p:${m.from}` } }).catch((e) => { if (e.code !== 11000) throw e; });
  }
  if (m.from_user_id && lead.waUser !== m.from_user_id) await leads.patch(lead._id, { waUser: m.from_user_id });
  await leads.gotReply(lead, { text, channel: "whatsapp", at });
  await messages.insertOne({ _id: newId(), leadId: lead._id, owner: lead.owner, channel: "whatsapp", dir: "in", kind: "reply", status: "received", waId: m.id, api: true, from: m.from || null, body: text.slice(0, 20000), at }).catch((e) => { if (e.code !== 11000) throw e; });
  if (settings.waAutoReplyOn && settings.waAutoReply.trim() && ready() && m.from && !leads.STOP_RE.test(text)) {
    const day = new Date(Date.now() - 24 * 3600000).toISOString();
    if (!(await messages.findOne({ leadId: lead._id, channel: "whatsapp", dir: "out", at: { $gt: day } }))) {
      const waId = await sendText(m.from, settings.waAutoReply);
      await messages.insertOne({ _id: newId(), leadId: lead._id, owner: lead.owner, channel: "whatsapp", dir: "out", kind: "auto", status: "sent", waId, api: true, to: m.from, body: settings.waAutoReply, at: new Date().toISOString(), byName: "automatic" });
    }
  }
}
const RANK = { sent: 1, delivered: 2, read: 3, failed: 4 };
async function handle(body) {
  const settings = await require("./settings").get(), messages = await col("messages");
  for (const entry of body.entry || []) for (const ch of entry.changes || []) {
    const v = ch.value || {};
    if (ch.field === "messages" && v.metadata && w.phoneId && v.metadata.phone_number_id !== w.phoneId) continue; // another number of the same app
    for (const m of v.messages || []) await incoming(m, (v.contacts || []).find((x) => x.wa_id === m.from) || (v.contacts || [])[0], settings);
    for (const s of v.statuses || []) {
      const have = await messages.findOne({ waId: s.id });
      if (!have || (RANK[s.status] || 0) <= (RANK[have.wa] || 0)) continue;
      await messages.updateOne({ _id: have._id }, { $set: { wa: s.status, ...(s.status === "failed" ? { status: "failed", error: s.errors?.[0]?.title || "Not delivered" } : {}) } });
      if (s.status === "failed") await (await col("leads")).updateOne({ _id: have.leadId, stage: "waiting" }, { $set: { stage: "failed" } });
    }
    for (const m of v.message_echoes || []) { // written in the WhatsApp Business app on the phone
      const lead = m.to && (await (await col("leads")).findOne({ keys: `p:${m.to}` }));
      if (!lead || (await messages.findOne({ waId: m.id }))) continue;
      const at = new Date(Number(m.timestamp) * 1000 || Date.now()).toISOString();
      await leads.wasSent(lead, "whatsapp", at, "reply", textOf(m));
      await messages.insertOne({ _id: newId(), leadId: lead._id, owner: lead.owner, channel: "whatsapp", dir: "out", kind: "reply", status: "sent", waId: m.id, api: true, to: m.to, body: textOf(m).slice(0, 20000), at, byName: "from the phone" }).catch((e) => { if (e.code !== 11000) throw e; });
    }
  }
}
module.exports = { ready, hookReady, sendText, sendTemplate, windowOpen, signed, handle, isMobile: c.isMobile };
