/** Users in MongoDB (password as scrypt hash only). The admin is only in .env. */
const { col, newId, secret } = require("../db");
class NameTaken extends Error { constructor() { super("This username is already in use. Choose another one."); this.code = "NAME_TAKEN"; } }
const out = (d) => { if (!d) return null; const { _id, ...x } = d; return { id: _id, ...x }; };
const taken = (e) => (e.code === 11000 ? new NameTaken() : e);
module.exports = {
  NameTaken, newId, secret,
  listUsers: async () => (await (await col("users")).find({}).sort({ createdAt: -1 }).toArray()).map(out),
  getUser: async (id) => out(await (await col("users")).findOne({ _id: String(id) })),
  findUser: async (username) => out(await (await col("users")).findOne({ username: String(username) })),
  insertUser: async ({ id, ...u }) => { try { await (await col("users")).insertOne({ _id: id, ...u }); } catch (e) { throw taken(e); } },
  updateUser: async (id, set, bump) => { try { return out(await (await col("users")).findOneAndUpdate({ _id: String(id) }, { $set: set, ...(bump ? { $inc: { version: 1 } } : {}) }, { returnDocument: "after" })); } catch (e) { throw taken(e); } },
};
