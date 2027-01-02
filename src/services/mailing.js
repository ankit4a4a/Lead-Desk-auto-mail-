/** One e-mail for everybody: written once on the dashboard, sent one by one to every lead that has not got it. */
const { col, getMeta, setMeta } = require("../db");
const settings = require("./settings");
const leads = require("./leads");
const { fill } = require("./fill");
const EMPTY = { subject: "A question for {company}", body: "Hello {first_name},\n\nI am {sender}. Write here who you are and what you offer, in two or three sentences.\n\nMay I send you the details? A short yes or no is enough.\n\n{sender}", auto: false, saved: false };
const { fail } = leads;
const clean = (v, max) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);

async function message(user) {
  const own = await getMeta(`mail-${user.id}`), m = own || (user.role === "admin" ? null : await getMeta("mail-admin"));
  return m ? { subject: m.subject, body: m.body, auto: Boolean(own && own.auto), saved: true } : { ...EMPTY };
}
// nobody is left out because a detail is missing: the text still reads well
const SPARE = { name: "there", first: "there", company: "your company", city: "your city" };
function write(text, lead, s) {
  const l = { ...lead, name: lead.name || SPARE.name, company: lead.company || SPARE.company, city: lead.city || SPARE.city };
  return fill(s.waNumber ? text : String(text).replace(/[ \t]*\{whatsapp\}[ \t]*\n?/gi, ""), l, s);
}
const compose = (m, lead, s) => ({ subject: write(m.subject, lead, s).replace(/\s*\n\s*/g, " "), body: write(m.body, lead, s) });

/** The new text also goes to everybody who is still waiting in the line. */
async function save(user, input) {
  const before = await message(user);
  const m = { subject: clean(input.subject ?? before.subject, 200).replace(/\s+/g, " "), body: clean(input.body ?? before.body, 10000), auto: input.auto === undefined ? before.auto : Boolean(input.auto) };
  if (!m.subject || !m.body) throw fail("The e-mail needs a subject and a text.");
  await setMeta(`mail-${user.id}`, m);
  const s = await settings.get(), all = await col("messages");
  const waiting = await all.find({ campaign: true, by: user.id, status: "approved" }).toArray();
  const who = new Map((await (await col("leads")).find({ _id: { $in: waiting.map((x) => x.leadId) } }).toArray()).map((l) => [l._id, l]));
  if (waiting.length) await all.bulkWrite(waiting.filter((x) => who.has(x.leadId)).map((x) => ({ updateOne: { filter: { _id: x._id, status: "approved" }, update: { $set: compose(m, who.get(x.leadId), s) } } })));
  return { ...m, saved: true, changed: waiting.length };
}

/** Leads that can get it now. ids: only these (then an unclear failure may be tried again). */
async function ready(user, ids) {
  const list = await (await col("leads")).find({ ...leads.seen(user), stage: "new", stop: false, "emails.0": { $exists: true }, ...(ids ? { _id: { $in: ids } } : {}) }).sort({ createdAt: 1 }).toArray();
  const had = new Set(await (await col("messages")).distinct("leadId", { leadId: { $in: list.map((l) => l._id) }, channel: "email", dir: "out", status: { $in: ["approved", "sending", "sent", ...(ids ? [] : ["failed"])] } }));
  return list.filter((l) => !had.has(l._id) && l.emails.some((e) => e !== l.badEmail));
}
async function sendAll(user, ids) {
  const m = await message(user), s = await settings.get();
  if (!m.saved) throw fail("Write your e-mail on the dashboard first.");
  if (/\{sender\}/i.test(`${m.subject}${m.body}`) && !s.senderName.trim()) throw fail("Enter your name on the dashboard first.");
  let list = await ready(user, ids); const all = await col("messages"), now = Date.now();
  if (!list.length) return { planned: 0 };
  // the id is made from the lead: two clicks at the same moment cannot plan two e-mails
  const past = Object.fromEntries((await all.aggregate([{ $match: { leadId: { $in: list.map((l) => l._id) }, channel: "email", dir: "out", status: { $ne: "draft" } } }, { $group: { _id: "$leadId", n: { $sum: 1 } } }]).toArray()).map((r) => [r._id, r.n]));
  list = await ready(user, ids); // looked at again AFTER counting: whoever was faster is seen here or has the same id
  if (!list.length) return { planned: 0 };
  await all.deleteMany({ leadId: { $in: list.map((l) => l._id) }, channel: "email", status: "draft" });
  // every working address of a lead gets its own e-mail
  const docs = list.flatMap((l, i) => l.emails.filter((e) => e !== l.badEmail).map((to, k) => ({ _id: `mail-${l._id}-${past[l._id] || 0}${k ? `-${k}` : ""}`, leadId: l._id, owner: l.owner, channel: "email", dir: "out", kind: "first", campaign: true, status: "approved", to, ...compose(m, l, s), at: new Date(now).toISOString(), approvedAt: new Date(now + i).toISOString(), approvedBy: user.username, by: user.id, byName: user.username })));
  try { return { planned: (await all.insertMany(docs, { ordered: false })).insertedCount, leads: list.length }; } catch (e) { if (e.code !== 11000) throw e; return { planned: e.result?.insertedCount || 0, leads: list.length }; }
}
/** Everybody who has not got it yet goes back to "Not sent". */
async function cancel(user) { return (await (await col("messages")).deleteMany({ ...leads.seen(user), campaign: true, status: "approved" })).deletedCount; }
async function auto(user, ids) { if (!ids.length || !(await message(user)).auto) return 0; try { return (await sendAll(user, ids)).planned; } catch (e) { if (e.bad) return 0; throw e; } }
module.exports = { write, message, save, compose, ready, sendAll, cancel, auto };
