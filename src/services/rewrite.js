/** AI rewrite: after every N e-mails the subject and text are worded again. Same meaning, same {placeholders}.
 *  Only the template goes to the AI, never a lead's name or address. */
const { getMeta, setMeta } = require("../db");
const mailboxes = require("./mailboxes");

const PROVIDERS = {
  gemini: { env: "GEMINI_API_KEY", model: "gemini-3.5-flash-lite", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions" },
  groq: { env: "GROQ_API_KEY", model: "openai/gpt-oss-20b", url: "https://api.groq.com/openai/v1/chat/completions" },
};
const bad = (m) => Object.assign(new Error(m), { bad: true });

async function raw() { const { _id, ...x } = (await getMeta("ai")) || {}; return { on: false, provider: "gemini", key: "", every: 30, problem: "", ...x }; }
async function keyOf(a) {
  if (a.key) { try { return await mailboxes.unlock(a.key); } catch (e) { return ""; } }
  return String(process.env[PROVIDERS[a.provider].env] || "").trim();
}
/** For the screen: never the key itself. */
async function get() { const a = await raw(); return { on: a.on, provider: a.provider, every: a.every, problem: a.problem, hasKey: Boolean(await keyOf(a)) }; }
async function save(input) {
  const old = await raw(), provider = PROVIDERS[input.provider] ? input.provider : old.provider;
  const every = Math.min(500, Math.max(5, Math.round(Number(input.every) || old.every)));
  const typed = String(input.key || "").trim();
  const a = { on: Boolean(input.on), provider, every, problem: "", key: typed ? await mailboxes.lock(typed) : provider === old.provider ? old.key : "" };
  if (a.on && !(await keyOf(a))) throw bad("Enter the API key first.");
  await setMeta("ai", a);
  return get();
}

const marks = (s) => (String(s).match(/\{[a-z_]+\}|https?:\/\/[^\s<>")]+|\d+(?:[.,]\d+)*/gi) || []).map((x) => x.toLowerCase()).sort().join(" ");
/** The new wording must keep every placeholder, link and number. */
function acceptable(from, to) {
  return Boolean(to && typeof to.subject === "string" && typeof to.body === "string" && to.subject.trim() && to.body.trim()
    && to.subject.length <= 200 && marks(from.subject) === marks(to.subject) && marks(from.body) === marks(to.body)
    && to.body.length >= from.body.length * 0.6 && to.body.length <= from.body.length * 1.6 + 80);
}
async function ask(a, message) {
  const p = PROVIDERS[a.provider];
  const res = await fetch(process.env.AI_API_URL || p.url, {
    method: "POST", signal: AbortSignal.timeout(30000),
    headers: { authorization: `Bearer ${await keyOf(a)}`, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.AI_MODEL || p.model, temperature: 0.8, messages: [
      { role: "system", content: "You reword an e-mail. Keep the meaning, the language, the tone, the line breaks and the length about the same. Do not add or remove facts, offers, promises or questions. Keep every {placeholder}, link and number exactly as it is, the same number of times. Answer with JSON only: {\"subject\":\"...\",\"body\":\"...\"}" },
      { role: "user", content: JSON.stringify({ subject: message.subject, body: message.body }) },
    ] }),
  });
  const b = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`AI answered ${res.status}: ${String((Array.isArray(b) ? b[0] : b)?.error?.message || "").slice(0, 200)}`);
  const text = String(b?.choices?.[0]?.message?.content || ""), json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let out; try { out = JSON.parse(json); } catch (e) { throw new Error("The AI did not answer in the expected form."); }
  if (!acceptable(message, out)) throw new Error("The AI changed a placeholder, link, number or the length. The old text is used.");
  return { subject: out.subject.replace(/\s*\n\s*/g, " ").trim(), body: out.body.trim() };
}

const hashOf = (m) => require("crypto").createHash("sha256").update(`${m.subject}\n${m.body}`).digest("hex");
/** The wording to use now. null: rewriting is off. The first block is your own text. */
async function template(userId, message) {
  const a = await raw();
  if (!a.on) return null;
  const id = `rewrite-${userId}`, hash = hashOf(message);
  let v = await getMeta(id);
  if (!v || v.hash !== hash) { v = { hash, used: 0, subject: message.subject, body: message.body, retryAt: 0 }; await setMeta(id, v); }
  if (v.used >= a.every && !(v.retryAt > Date.now())) {
    try {
      const next = await ask(a, message);
      v = { ...v, ...next, used: 0, retryAt: 0 };
      await setMeta("ai", { problem: "" });
    } catch (e) { // the e-mail still goes out, with the last wording
      v = { ...v, retryAt: Date.now() + 10 * 60000 };
      await setMeta("ai", { problem: e.message });
    }
    await setMeta(id, v);
  }
  return { subject: v.subject, body: v.body };
}
async function used(userId) { const id = `rewrite-${userId}`, v = await getMeta(id); if (v) await setMeta(id, { used: v.used + 1 }); }
/** "Show me a sample" on the screen. */
async function sample(message) {
  const a = await raw();
  if (!(await keyOf(a))) throw bad("Save the API key first.");
  try { return await ask(a, message); } catch (e) { throw bad(e.message); }
}
module.exports = { get, save, template, used, sample, acceptable };
