/** Gmail over https (Render's free plan blocks SMTP). Several accounts, added by the admin. */
const crypto = require("crypto");
const config = require("../config");
const mailboxes = require("./mailboxes");
const g = config.google;
const ready = async () => { const a = await mailboxes.app(); return Boolean(a.id && a.secret); };
const redirect = () => `${config.publicUrl}/api/gmail/callback`;
const SCOPES = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"];

const authUrl = async (state) => `${g.authUrl}?${new URLSearchParams({ client_id: (await mailboxes.app()).id, redirect_uri: redirect(), response_type: "code", scope: SCOPES.join(" "), access_type: "offline", prompt: "consent select_account", state })}`;
class GmailError extends Error { constructor(m, o) { super(m); Object.assign(this, o); } }
async function request(url, opt = {}) {
  let res;
  try { res = await fetch(url, { ...opt, signal: AbortSignal.timeout(30000) }); } catch (e) { throw new GmailError(`No connection to Google (${e.name === "TimeoutError" ? "time over" : "network"})`, { unsure: true }); }
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  const reason = body.error?.errors?.[0]?.reason || (typeof body.error === "string" ? body.error : body.error?.status) || "";
  throw new GmailError(body.error?.message || body.error_description || `Google answered ${res.status}`, { status: res.status, reason, unsure: res.status >= 500 });
}
const tokenCall = (a, p) => request(g.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: a.id, client_secret: a.secret, ...p }) });
const access = new Map(); // address -> { token, until }
const keep = (email, t) => access.set(email, { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 });
async function connectWith(code) {
  const a = await mailboxes.app();
  const t = await tokenCall(a, { code, grant_type: "authorization_code", redirect_uri: redirect() });
  if (!t.refresh_token) throw new Error("Google gave no lasting login. Remove the app under myaccount.google.com/permissions and add the account again.");
  if (t.scope && !SCOPES.every((s) => t.scope.split(" ").includes(s))) throw new Error("Tick both boxes (send e-mail, read e-mail) on Google's page and try again.");
  const me = (await request(`${g.api}/profile`, { headers: { authorization: `Bearer ${t.access_token}` } })).emailAddress.toLowerCase();
  const login = { clientId: a.id, clientSecret: await mailboxes.lock(a.secret), refresh: await mailboxes.lock(t.refresh_token), problem: null };
  if (await mailboxes.get(me)) await mailboxes.set(me, login); // added again: same history, same count for today
  else await (await require("../db").col("mailboxes")).insertOne({ _id: me, ...login, on: true, connectedAt: new Date().toISOString(), lastSync: Date.now() - 60000, nextAt: 0 });
  keep(me, t);
  return me;
}
async function status() {
  const all = await mailboxes.list(), good = all.filter(mailboxes.connected), bad = all.find((b) => !mailboxes.connected(b));
  return { ready: await ready(), connected: good.length > 0, email: (good[0] && good[0]._id) || null, count: good.length, problem: !good.length && bad ? `${bad._id}: ${bad.problem}` : null, redirect: redirect() };
}
async function disconnect(email) { access.delete(email); await mailboxes.remove(email); }

async function token(email) {
  const hit = access.get(email);
  if (hit && hit.until > Date.now()) return hit.token;
  const box = await mailboxes.get(email);
  if (!box || !box.refresh) throw new GmailError(`${email || "Gmail"} is not connected`, { login: true });
  const lost = async (why) => { await mailboxes.set(email, { problem: why }); throw new GmailError(`${email} must be added again`, { login: true }); };
  let refresh, secret;
  try { refresh = await mailboxes.unlock(box.refresh); secret = await mailboxes.unlock(box.clientSecret); } catch (e) { return lost("The saved login cannot be read. Add this account again."); }
  try {
    const t = await tokenCall({ id: box.clientId, secret }, { refresh_token: refresh, grant_type: "refresh_token" });
    keep(email, t);
    return t.access_token;
  } catch (e) {
    if (e.reason === "invalid_grant") return lost("Google ended the login. Add this account again. If this happens every 7 days, publish the Google project (it is in \"Testing\").");
    e.before = true; // nothing was sent yet
    throw e;
  }
}
async function call(email, path, opt = {}) {
  for (let i = 0; ; i++) {
    const t = await token(email);
    try { return await request(`${g.api}${path}`, { ...opt, headers: { authorization: `Bearer ${t}`, ...(opt.body ? { "content-type": "application/json" } : {}) } }); } catch (e) { if (e.status === 401 && !i) { access.delete(email); continue; } throw e; }
  }
}

// ---- writing ----
const plain = (v) => String(v || "").replace(/[\r\n]+/g, " ").trim(); // no extra header can be smuggled in
const word = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : (Buffer.from(v, "utf8").toString().match(/[\s\S]{1,12}/gu) || []).map((p) => `=?UTF-8?B?${Buffer.from(p).toString("base64")}?=`).join("\r\n "));
const b64 = (v) => Buffer.from(v, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
/** Mostly Latin text goes out readable (quoted-printable): filters give minus points for plain text hidden in base64. */
function qp(v) {
  return v.replace(/\r\n?/g, "\n").split("\n").map((line) => {
    const out = []; let cur = "";
    const bytes = Buffer.from(line, "utf8");
    bytes.forEach((b, i) => {
      const last = i === bytes.length - 1, plainChar = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last);
      const c = plainChar ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, "0")}`;
      if (cur.length + c.length > 75) { out.push(`${cur}=`); cur = ""; }
      cur += c;
    });
    return [...out, cur].join("\r\n");
  }).join("\r\n");
}
function part(type, v) {
  const latin = (v.match(/[^\x00-\x7f]/g) || []).length <= v.length / 5;
  return [`Content-Type: ${type}; charset=UTF-8`, `Content-Transfer-Encoding: ${latin ? "quoted-printable" : "base64"}`, "", latin ? qp(v) : b64(v)];
}
function mime({ from, name, to, subject, text, html, inReplyTo, stopUrl }) {
  const b = `=_${crypto.randomBytes(12).toString("hex")}`;
  const n = plain(name).replace(/["\\]/g, "");
  return [`From: ${n ? (/^[\x20-\x7e]*$/.test(n) ? `"${n}"` : word(n)) + " " : ""}<${from}>`, `To: <${plain(to)}>`, `Subject: ${word(plain(subject))}`, "MIME-Version: 1.0",
    ...(inReplyTo ? [`In-Reply-To: ${plain(inReplyTo)}`, `References: ${plain(inReplyTo)}`] : []),
    ...(stopUrl ? [`List-Unsubscribe: <${stopUrl}>`, "List-Unsubscribe-Post: List-Unsubscribe=One-Click"] : []),
    ...(html ? [`Content-Type: multipart/alternative; boundary="${b}"`, "",
      `--${b}`, ...part("text/plain", text), `--${b}`, ...part("text/html", html), `--${b}--`, ""]
      : [...part("text/plain", text), ""])].join("\r\n");
}
async function send(email, mail) {
  await token(email); // a login problem shows up before anything is sent
  const r = await call(email, "/messages/send", { method: "POST", body: JSON.stringify({ raw: Buffer.from(mime({ ...mail, from: email })).toString("base64url"), ...(mail.threadId ? { threadId: mail.threadId } : {}) }) });
  let rfcId = null;
  try { rfcId = headerOf(await call(email, `/messages/${r.id}?format=metadata&metadataHeaders=Message-ID`), "message-id"); } catch (e) { /* only needed for nicer threads */ }
  return { gmailId: r.id, threadId: r.threadId, rfcId };
}

// ---- reading ----
const headerOf = (m, name) => ((m.payload?.headers || []).find((h) => h.name.toLowerCase() === name) || {}).value || "";
const addressOf = (v) => { const m = /<([^<>\s]+@[^<>\s]+)>/.exec(v) || /([^\s<>"]+@[^\s<>"]+)/.exec(v); return m ? m[1].toLowerCase() : ""; };
function bodyOf(payload) {
  const found = { "text/plain": "", "text/html": "" };
  const walk = (p) => { if (!p) return; if (p.mimeType in found && p.body?.data && !p.filename) found[p.mimeType] += Buffer.from(p.body.data, "base64url").toString("utf8"); (p.parts || []).forEach(walk); };
  walk(payload);
  if (found["text/plain"].trim()) return found["text/plain"];
  return found["text/html"].replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "").replace(/<(?:blockquote|div class="gmail_quote")[\s\S]*$/i, "").replace(/<br\s*\/?>|<\/(?:p|div|li|tr)>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");
}
/** Only the new text, without the quoted old mail. */
function newText(body) {
  const lines = String(body).replace(/\r/g, "").split("\n"), out = [];
  for (let i = 0; i < lines.length; i++) {
    const two = `${lines[i]} ${lines[i + 1] || ""}`;
    if (/^\s*(?:On\b.{5,200}\bwrote:|-{2,}\s*(?:Original Message|Forwarded message)|_{10,})/i.test(two) || (/^From:\s.+@/i.test(lines[i]) && /^(?:Sent|Date|To):/im.test(lines.slice(i + 1, i + 4).join("\n")))) break;
    if (!/^\s*>/.test(lines[i])) out.push(lines[i]);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
module.exports = { ready, authUrl, connectWith, status, disconnect, call, send, mime, headerOf, addressOf, bodyOf, newText, GmailError };
