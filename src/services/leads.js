/** Lead rules. stage: new -> waiting -> replied | closed | failed. "stop" = never write again. */
const crypto = require("crypto");
const { col, newId } = require("../db");
const c = require("./contacts");
const fail = (m, code = 400) => Object.assign(new Error(m), { bad: true, code });
const newRef = () => Array.from(crypto.randomBytes(6), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("");
const seen = (user) => (user.role === "admin" ? {} : { owner: user.id });

async function create(user, input, more = {}) {
  const l = { name: c.text(input.name), company: c.text(input.company), city: c.text(input.city, 60), note: String(input.note || "").trim().slice(0, 2000), emails: c.emails(input.emails || input.email || []), phones: c.phones(input.phones ? input.phones.map((p) => (/^\d{11,15}$/.test(p) ? `+${p}` : p)) : input.phone || []) };
  if (!l.emails.length && !l.phones.length) throw fail("Enter a valid e-mail or phone number.");
  if (!l.name && !l.company) throw fail("Enter a name or a company.");
  if (await (await col("blocked")).findOne({ _id: { $in: c.keysOf(l) } })) throw fail("This person asked not to be contacted.", 409);
  const now = new Date().toISOString();
  const doc = { _id: newId(), ref: newRef(), ...l, keys: c.keysOf(l), owner: user.id, ownerName: user.username, stage: "new", allowed: false, allowedNote: "", stop: false, outcome: null, unread: false, reminders: 0, createdAt: now, updatedAt: now, ...more };
  try { await (await col("leads")).insertOne(doc); return doc; } catch (e) {
    if (e.code !== 11000) throw e;
    const have = await (await col("leads")).findOne({ keys: { $in: doc.keys } });
    if (!have) return create(user, input, more); // the ref was taken
    throw Object.assign(fail(user.role === "admin" || have.owner === user.id ? `Already saved: ${have.name || have.company}${user.role === "admin" ? ` (${have.ownerName})` : ""}` : "This contact is already with another user.", 409), { duplicate: true });
  }
}
/** Many rows at once. Known contacts (also twice in the same list) and people who said stop are left out. save = false: only the numbers. */
async function createMany(user, rows, save) {
  const all = await col("leads"), known = new Set(), stopped = new Set(), docs = []; let twice = 0, stop = 0;
  const keys = [...new Set(rows.flatMap(c.keysOf))];
  for (let i = 0; i < keys.length; i += 2000) {
    const part = keys.slice(i, i + 2000);
    for (const l of await all.find({ keys: { $in: part } }).project({ keys: 1 }).toArray()) l.keys.forEach((k) => known.add(k));
    for (const b of await (await col("blocked")).find({ _id: { $in: part } }).toArray()) stopped.add(b._id);
  }
  const t = Date.now();
  rows.forEach((r, i) => {
    const own = c.keysOf(r);
    if (own.some((k) => stopped.has(k))) { stop++; return; }
    if (own.some((k) => known.has(k))) { twice++; return; }
    own.forEach((k) => known.add(k));
    const at = new Date(t + i).toISOString(); // keeps the order of the list
    docs.push({ _id: newId(), ref: newRef(), name: r.name, company: r.company, city: r.city, note: r.note, emails: r.emails, phones: r.phones, keys: own, owner: user.id, ownerName: user.username, stage: "new", allowed: false, allowedNote: "", stop: false, outcome: null, unread: false, reminders: 0, createdAt: at, updatedAt: at });
  });
  const ids = new Set(docs.map((d) => d._id)), mail = docs.filter((d) => d.emails.length).length;
  if (save && docs.length) {
    try { await all.insertMany(docs, { ordered: false }); } catch (e) {
      if (e.code !== 11000) throw e;
      for (const w of [e.writeErrors].flat().filter(Boolean)) { ids.delete(docs[w.index]._id); twice++; } // saved by somebody else at the same moment
    }
  }
  return { ids: [...ids], fresh: ids.size, mail, twice, stop };
}
async function mine(user, id) {
  const l = await (await col("leads")).findOne({ _id: String(id), ...seen(user) });
  if (!l) throw fail("Lead not found. Reload the list.", 404);
  return l;
}
async function patch(id, set, inc) {
  return (await col("leads")).findOneAndUpdate({ _id: id }, { $set: { ...set, updatedAt: new Date().toISOString() }, ...(inc ? { $inc: inc } : {}) }, { returnDocument: "after" });
}
/** Nothing that was planned goes out any more (reply came, stop, wrong address). */
async function cancelPlanned(leadId, why) {
  await (await col("messages")).updateMany({ leadId, status: { $in: ["draft", "approved"] } }, { $set: { status: "cancelled", error: why } });
}
async function stop(id, why) { const l = await patch(id, { stop: true, stopWhy: why, allowed: false }); await cancelPlanned(id, "Do not contact"); return l; }

// "please do not mail me" - only in a short answer, a long text can hold these words by chance
const STOP_RE = /\b(?:stop|unsubscribe|remove me|(?:do not|don'?t) (?:e-?mail|mail|contact|message|write|whatsapp)|not interested|mat bhej\w*|mat karo|band karo)\b/i;
// "STOP" alone in the first line, whatever signature stands below it
const STOP_LINE = /^\W*(?:please\s+)?(?:stop|unsubscribe|remove me)\W*$/i;
async function gotReply(lead, { text, channel, at }) {
  const wantsStop = (text.length <= 200 && STOP_RE.test(text)) || STOP_LINE.test(text.trim().split("\n")[0]);
  await cancelPlanned(lead._id, "The lead replied");
  await patch(lead._id, { stage: "replied", unread: true, lastInAt: at, lastText: text.slice(0, 200), lastChannel: channel, ...(wantsStop ? { stop: true, stopWhy: "Asked for it in the reply", allowed: false } : {}) });
}
async function wasSent(lead, channel, at, kind, text) {
  const set = { lastOutAt: at, ...(lead.stage === "replied" ? {} : { stage: "waiting", lastText: text.slice(0, 200), lastChannel: channel }) };
  await patch(lead._id, set, kind === "reminder" ? { reminders: 1 } : null);
}
module.exports = { create, createMany, mine, seen, patch, cancelPlanned, stop, gotReply, wasSent, fail, STOP_RE };
