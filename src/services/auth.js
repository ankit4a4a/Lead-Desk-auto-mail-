/** Passwords, login tokens and the login brake. No extra package: everything is Node's own crypto. */
const crypto = require("crypto");
const { promisify } = require("util");
const accounts = require("./accounts");
const scrypt = promisify(crypto.scrypt);

const SESSION_DAYS = Math.min(90, Math.max(1, Number(process.env.SESSION_DAYS) || 7));
const SESSION_MS = SESSION_DAYS * 86400000;
const COOKIE = "desk_session"; // own name: both tools can run on localhost

const digest = (v) => crypto.createHash("sha256").update(String(v)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));
const nameOf = (v) => String(v ?? "").trim().toLowerCase();

// ---- the admin: only in .env ----
const adminName = () => nameOf(process.env.ADMIN_USER || "admin");
const adminReady = () => Boolean(process.env.ADMIN_PASSWORD);
const adminUser = () => ({ id: "admin", username: adminName(), name: "Admin", role: "admin" });

// ---- passwords of the users: scrypt with an own salt, never the password itself ----
const N = 32768, R = 8, P = 1, MEM = 64 * 1024 * 1024;
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, 32, { N, r: R, p: P, maxmem: MEM });
  return `scrypt$${N}$${salt.toString("base64")}$${key.toString("base64")}`;
}
const NOBODY = `scrypt$${N}$${crypto.randomBytes(16).toString("base64")}$${crypto.randomBytes(32).toString("base64")}`;
async function checkPassword(password, stored) {
  const [, n, salt, key] = String(stored || NOBODY).split("$"); // an unknown user takes as long as a known one
  const want = Buffer.from(key, "base64");
  const got = await scrypt(String(password), Buffer.from(salt, "base64"), want.length, { N: Number(n), r: R, p: P, maxmem: MEM });
  return crypto.timingSafeEqual(got, want) && Boolean(stored);
}

// ---- token = data.signature. A new password / "disable" raises the version, so old tokens stop working ----
let secretCache = null;
const emergency = crypto.randomBytes(32).toString("hex"); // database not reachable: the admin can still log in
async function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (secretCache) return secretCache;
  try { secretCache = await accounts.secret(); return secretCache; } catch (e) { return emergency; }
}
const sign = (text, key) => crypto.createHmac("sha256", key).update(text).digest("base64url");
const adminVersion = (key) => sign(`${adminName()}\n${process.env.ADMIN_PASSWORD}`, `admin:${key}`).slice(0, 16);

async function issueToken(user) {
  const key = await secret();
  const v = user.role === "admin" ? adminVersion(key) : user.version || 1;
  const body = Buffer.from(JSON.stringify({ u: user.id, v, e: Date.now() + SESSION_MS })).toString("base64url");
  return `${body}.${sign(body, key)}`;
}

// The page asks every second during a scan: the user is read from the database at most every 10 s.
const seen = new Map(); // id -> { user, at }
const forget = (id) => seen.delete(id);
async function loadUser(id) {
  const hit = seen.get(id);
  if (hit && Date.now() - hit.at < 10000) return hit.user;
  const user = await accounts.getUser(id);
  seen.set(id, { user, at: Date.now() });
  if (seen.size > 5000) seen.clear();
  if (user && Date.now() - Date.parse(user.lastSeenAt || 0) > 60000) accounts.updateUser(id, { lastSeenAt: new Date().toISOString() }).catch(() => {});
  return user;
}

/** -> { user, renew } or null. Throws only when the database cannot be read. */
async function readToken(token) {
  const [body, mac, extra] = String(token || "").split(".");
  if (!body || !mac || extra !== undefined) return null;
  const key = await secret();
  if (!same(mac, sign(body, key))) return null;
  let t;
  try { t = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch (e) { return null; }
  if (!(t.e > Date.now())) return null;
  const renew = t.e - Date.now() < SESSION_MS / 2;
  if (t.u === "admin") return adminReady() && t.v === adminVersion(key) ? { user: adminUser(), renew } : null;
  const u = await loadUser(t.u);
  if (!u || !u.active || u.deletedAt || (u.version || 1) !== t.v) return null;
  return { user: { id: u.id, username: u.username, name: u.name || u.username, role: "user", version: u.version || 1 }, renew };
}

/** -> user or null */
async function login(username, password) {
  const name = nameOf(username);
  if (name === adminName()) return adminReady() && same(password, process.env.ADMIN_PASSWORD) ? adminUser() : null;
  const u = await accounts.findUser(name);
  const ok = await checkPassword(password, u && !u.deletedAt ? u.passwordHash : null);
  if (!ok) return null;
  if (!u.active) return { disabled: true };
  await accounts.updateUser(u.id, { lastLoginAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() });
  forget(u.id);
  return { id: u.id, username: u.username, name: u.name || u.username, role: "user", version: u.version || 1 };
}

// ---- brake: 5 wrong passwords for one name (or 40 for one address) -> 15 minutes pause ----
const WINDOW = 15 * 60000;
const fails = new Map(); // key -> { n, until }
const keysOf = (ip, name) => [[`n:${ip}|${nameOf(name).slice(0, 80)}`, 5], [`i:${ip}`, 40]];
function waitMs(ip, name) {
  const now = Date.now();
  return Math.max(0, ...keysOf(ip, name).map(([k, max]) => { const f = fails.get(k); return f && f.n >= max && f.until > now ? f.until - now : 0; }));
}
/** Counted BEFORE the password is checked, so many tries at the same moment cannot slip through. */
function countTry(ip, name) {
  const now = Date.now();
  if (fails.size > 20000) for (const [k, f] of fails) if (f.until <= now) fails.delete(k);
  for (const [k] of keysOf(ip, name)) {
    const f = fails.get(k);
    if (f && f.until > now) f.n++; else fails.set(k, { n: 1, until: now + WINDOW });
  }
}
function clearTries(ip, name) {
  const [[k], [ipKey]] = keysOf(ip, name);
  fails.delete(k);
  const f = fails.get(ipKey);
  if (f) f.n = Math.max(0, f.n - 1);
}

module.exports = { COOKIE, SESSION_MS, adminName, adminReady, adminUser, nameOf, hashPassword, checkPassword, issueToken, readToken, login, forget, waitMs, countTry, clearTries, _fails: fails };
