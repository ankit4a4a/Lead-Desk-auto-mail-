/**
 * MongoDB. Every collection starts with "desk_", so the tool can share a cluster (or even a database) with others.
 * desk_leads, desk_messages, desk_templates, desk_users, desk_meta (settings, Gmail login, locks)
 */
const crypto = require("crypto");
const { MongoClient } = require("mongodb");
const config = require("./config");
let client = null, connecting = null;

const safeMessage = (e) => String((e && e.message) || e).replace(/mongodb(\+srv)?:\/\/[^@\s]*@/gi, "mongodb://***@");
const newId = () => crypto.randomBytes(12).toString("hex");

async function connect() {
  if (!config.mongoUri) throw new Error("MONGODB_URI is not set");
  if (client) return client.db(config.mongoDb);
  if (!connecting) {
    connecting = (async () => {
      const c = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000, maxPoolSize: 10, ignoreUndefined: true });
      await c.connect();
      const d = c.db(config.mongoDb);
      const ix = (name, keys, o) => d.collection(`desk_${name}`).createIndex(keys, o);
      await ix("leads", { keys: 1 }, { unique: true }); // one e-mail address / number belongs to one lead only
      await ix("leads", { ref: 1 }, { unique: true });
      await ix("leads", { owner: 1, stage: 1, updatedAt: -1 });
      await ix("messages", { leadId: 1, at: 1 });
      await ix("messages", { status: 1, channel: 1, at: 1 });
      await ix("messages", { threadId: 1 });
      await ix("messages", { gmailId: 1 }, { unique: true, partialFilterExpression: { gmailId: { $type: "string" } } });
      await ix("messages", { waId: 1 }, { unique: true, partialFilterExpression: { waId: { $type: "string" } } });
      await ix("users", { username: 1 }, { unique: true });
      client = c;
    })().finally(() => { connecting = null; });
  }
  await connecting;
  return client.db(config.mongoDb);
}
const col = async (name) => (await connect()).collection(`desk_${name}`);
async function close() { const c = client; client = null; if (c) await c.close().catch(() => {}); }

// ---- small values ----
const getMeta = async (id) => (await col("meta")).findOne({ _id: id });
const setMeta = async (id, set) => { await (await col("meta")).updateOne({ _id: id }, { $set: set }, { upsert: true }); };
async function secret() {
  const c = await col("meta");
  await c.updateOne({ _id: "session-secret" }, { $setOnInsert: { value: crypto.randomBytes(32).toString("hex") } }, { upsert: true }).catch((e) => { if (e.code !== 11000) throw e; });
  return (await c.findOne({ _id: "session-secret" })).value;
}
/** Only one server at a time sends and reads (Render runs two for a moment while deploying). */
async function lease(name, owner, ms) {
  const c = await col("meta"), now = Date.now();
  try {
    const r = await c.updateOne({ _id: `lease-${name}`, $or: [{ owner }, { until: { $lt: now } }] }, { $set: { owner, until: now + ms } }, { upsert: true });
    return r.matchedCount + r.upsertedCount > 0;
  } catch (e) { if (e.code === 11000) return false; throw e; }
}
module.exports = { connect, col, close, newId, safeMessage, getMeta, setMeta, secret, lease };
