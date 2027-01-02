/** Auto WhatsApp: the approved template goes by itself to every Allowed lead that has had no WhatsApp yet. */
const { col, newId, getMeta, setMeta } = require("../db");
const settings = require("./settings");
const wa = require("./whatsapp");
const c = require("./contacts");
const { fill, missing } = require("./fill");

const get = async () => { const { _id, ...x } = (await getMeta("waAuto")) || {}; return { on: false, name: "", lang: "en", params: [], problem: "", ...x }; };
const cancelWaiting = async () => (await col("messages")).updateMany({ channel: "whatsapp", auto: true, status: "approved" }, { $set: { status: "cancelled", error: "Auto WhatsApp was switched off" } });

async function save(input) {
  const set = { on: Boolean(input.on), name: String(input.name || "").trim(), lang: String(input.lang || "en").trim(), params: (Array.isArray(input.params) ? input.params : []).map((p) => c.text(p, 300)).filter(Boolean).slice(0, 10), problem: "" };
  if (set.on) {
    if (!wa.ready()) throw Object.assign(new Error("The WhatsApp API is not connected."), { bad: true });
    if (!/^[a-z0-9_]{1,512}$/.test(set.name) || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(set.lang)) throw Object.assign(new Error("Enter the template name (small letters, _) and the language, e.g. en or hi."), { bad: true });
  }
  await cancelWaiting(); // a changed template or "off" must not leave old ones in line
  await setMeta("waAuto", set);
  if (set.on) await plan();
  return get();
}
/** Meta refuses the keys or the template: every other message would fail the same way, so stop. */
async function fail(problem) { await setMeta("waAuto", { on: false, problem }); await cancelWaiting(); }

/** Puts the leads that are due in line. Never a second automatic message to the same lead. */
async function plan() {
  const a = await get();
  if (!a.on || !wa.ready()) return 0;
  const s = await settings.get(), messages = await col("messages"), now = new Date().toISOString();
  const had = new Set(await messages.distinct("leadId", { channel: "whatsapp", dir: "out", status: { $in: ["approved", "sending", "sent", "failed"] } }));
  let made = 0;
  for (const l of await (await col("leads")).find({ allowed: true, stop: false }).toArray()) {
    const to = l.phones.find(c.isMobile), params = a.params.map((p) => fill(p, l, s, { keepButton: false }));
    if (!to || had.has(l._id) || params.some((p) => missing(p, s).length)) continue;
    await messages.insertOne({ _id: newId(), leadId: l._id, owner: l.owner, channel: "whatsapp", dir: "out", kind: "more", auto: true, status: "approved", approvedAt: now, approvedBy: "automatic", to, subject: "", body: `Template "${a.name}"${params.length ? `: ${params.join(" | ")}` : ""}`, waTemplate: { name: a.name, lang: a.lang, params }, at: now, by: l.owner, byName: "automatic" });
    made++;
  }
  return made;
}
module.exports = { get, save, plan, fail };
