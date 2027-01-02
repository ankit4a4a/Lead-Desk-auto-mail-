/** Whole way with a real MongoDB (TEST_MONGODB_URI) and stand-ins for Google and Meta. */
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { spawn } = require("child_process");
const path = require("path");
const URI = process.env.TEST_MONGODB_URI, skip = URI ? false : "TEST_MONGODB_URI is not set";
const DB = `desk_test_${process.pid}`, PORT = 5600 + (process.pid % 300), GP = PORT + 400;
Object.assign(process.env, { MONGODB_URI: URI || "", MONGODB_DB: DB, PORT: String(PORT), PUBLIC_URL: "https://desk.example.com", ADMIN_USER: "boss", ADMIN_PASSWORD: "boss-password-1", GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", GOOGLE_TOKEN_URL: `http://127.0.0.1:${GP}/token`, GMAIL_API_URL: `http://127.0.0.1:${GP}/g`, WA_API_URL: `http://127.0.0.1:${GP}/wa`, WA_TOKEN: "t", WA_PHONE_NUMBER_ID: "555", WA_VERIFY_TOKEN: "vv", WA_APP_SECRET: "app", WHATSAPP: "on", MX_CHECK: "on", WORKER: "off", APP_TIMEZONE: "Asia/Kolkata", RENDER: "" });
const f = require("./fake")();
const db = require("../src/db"), worker = require("../src/services/worker"), { syncReplies } = require("../src/services/sync"), gmail = require("../src/services/gmail");
const domain = require("../src/services/domain");
domain.ask.mx = async (d) => { if (d === "dead.invalid") throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); return [{ exchange: `mx.${d}`, priority: 1 }]; };
/** Text of a mail part as the receiver sees it. */
const unpack = (part) => { const [h, ...b] = part.split("\r\n\r\n"), t = b.join("\r\n\r\n"); return /quoted-printable/.test(h) ? Buffer.from(t.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (m, x) => String.fromCharCode(parseInt(x, 16))), "latin1").toString("utf8").replace(/\r\n/g, "\n") : Buffer.from(t, "base64").toString(); };
const base = `http://127.0.0.1:${PORT}`, DAY = 86400000;
const NOON = (() => { const d = new Date(); d.setUTCHours(6, 30, 0, 0); return d.getTime(); })(); // 12:00 in India
let srv, boss, asha, ravi;
const call = async (cookie, method, url, body) => { const r = await fetch(base + url, { method, redirect: "manual", headers: { cookie: cookie || "", ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = {}; } return { status: r.status, ...j, raw: t, head: r.headers }; };
const login = async (username, password) => (await call("", "POST", "/api/auth/login", { username, password })).head.get("set-cookie").split(";")[0];
const add = async (who, x) => { const r = await call(who, "POST", "/api/leads", x); assert.equal(r.status, 201, r.raw); return r.lead; };
const open = (who, id) => call(who, "GET", `/api/leads/${id}`);
const next = async (t = NOON) => { await db.setMeta("queue", { nextAt: 0 }); await (await db.col("mailboxes")).updateMany({}, { $set: { nextAt: 0 } }); return worker.sendNext(t); };
const plan = async (who, id, subject = "Hi {first_name}", body = "About {company}") => { const d = await call(who, "POST", "/api/drafts", { subject, body, leadIds: [id] }); assert.equal(d.made, 1, d.raw); const q = await call(who, "GET", "/api/queue"); const m = q.drafts.find((x) => x.leadId === id); const a = await call(who, "POST", "/api/messages/approve", { ids: [m.id] }); return { m, a }; };
const mailed = async (who, x) => { const l = await add(who, x); await plan(who, l.id); assert.equal(await next(), "sent"); return { l, mail: f.sent.at(-1) }; };

before(async () => {
  if (skip) return;
  await new Promise((r) => f.server.listen(GP, "127.0.0.1", r));
  srv = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), env: process.env, stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch (e) { /* starts */ } await new Promise((r) => setTimeout(r, 100)); }
  boss = await login("boss", "boss-password-1");
  for (const u of ["asha", "ravi"]) assert.equal((await call(boss, "POST", "/api/admin/users", { username: u, password: "password-123" })).status, 201);
  asha = await login("asha", "password-123"); ravi = await login("ravi", "password-123");
  await call(boss, "PUT", "/api/admin/settings", { senderName: "Ankit", waNumber: "98765 00000", stopLink: true });
});
after(async () => { if (skip) return; srv.kill(); await (await db.connect()).dropDatabase(); await db.close(); f.server.close(); });
beforeEach(async () => { if (skip) return; f.sendError = f.tokenError = null; await (await db.col("meta")).deleteMany({ gone: true }); await (await db.col("messages")).updateMany({ day: { $exists: true } }, { $unset: { day: "" } }); await (await db.col("messages")).deleteMany({ status: { $in: ["draft", "approved"] } }); });

test("Gmail login: state is checked, login is stored encrypted, only the admin", { skip }, async () => {
  assert.equal((await call(asha, "GET", "/api/gmail/connect")).status, 403);
  const c = await call(boss, "GET", "/api/gmail/connect"), to = new URL(c.head.get("location")), ck = c.head.get("set-cookie").split(";")[0];
  assert.equal(to.searchParams.get("redirect_uri"), "https://desk.example.com/api/gmail/callback");
  assert.match((await call(`${boss}; ${ck}`, "GET", "/api/gmail/callback?code=x&state=wrong")).head.get("location"), /too%20long/);
  assert.equal((await call(`${boss}; ${ck}`, "GET", `/api/gmail/callback?code=x&state=${to.searchParams.get("state")}`)).head.get("location"), "/?gmail=ok#accounts");
  const m = await (await db.col("mailboxes")).findOne({ _id: "me@test.in" }); assert.ok(m.refresh.length > 20 && !m.refresh.includes("r:me") && m.clientSecret !== "sec");
});
test("users see only their own leads; doubles are refused", { skip }, async () => {
  const l = await add(asha, { name: "Dr. Neha Rao", company: "Rao Foods", city: "Pune", email: "neha@rao.in", phone: "98200 11111" });
  assert.deepEqual([l.emails, l.phones, l.stage], [["neha@rao.in"], ["919820011111"], "new"]);
  assert.equal((await open(ravi, l.id)).status, 404); assert.equal((await open(boss, l.id)).status, 200);
  const d = await call(ravi, "POST", "/api/leads", { name: "N", phone: "+91 9820011111" }); assert.equal(d.status, 409); assert.doesNotMatch(d.error, /Neha/);
  assert.equal((await call(ravi, "GET", "/api/leads")).leads.length, 0);
  for (const [m, u] of [["PATCH", ""], ["DELETE", ""], ["POST", "/send"], ["POST", "/log"]]) assert.equal((await call(ravi, m, `/api/leads/${l.id}${u}`, { channel: "phone", dir: "in", body: "x" })).status, 404);
  assert.equal((await call("", "GET", "/api/leads")).status, 401); assert.equal((await call(asha, "GET", "/api/admin/users")).status, 403);
});
test("rows from the scraper's Copy all, with further lines", { skip }, async () => {
  const t = "24 Dec 2026\tAmit Jain\tJain Tex\tSurat\tinfo@jaintex.in\t'+91 98111 22222\tamit@jaintex.in\t\n\t\t\t\tsales@jaintex.in\t\t\t+91 98111 33333\n23 Dec 2026\tNo Contact\tX\tY\t\t\t\t\n24 Dec 2026\tNeha\tRao\tPune\tneha@rao.in\t\t\t";
  const p = await call(asha, "POST", "/api/leads/import", { text: t }); assert.deepEqual([p.total, p.good, p.twice, p.skipped], [3, 1, 1, 1]);
  const r = await call(asha, "POST", "/api/leads/import", { text: t, save: true }); assert.deepEqual([r.added, r.twice, r.skipped], [1, 1, 1]);
  const l = (await call(asha, "GET", "/api/leads?q=jain")).leads[0]; assert.equal(l.emails.length, 3); assert.equal(l.phones.length, 2); assert.equal(l.name, "Amit Jain");
  const h = await call(asha, "POST", "/api/leads/import", { text: "Name,Phone,Email,Company\nMina,9833344444,mina@x.in,\"X, Ltd\"" }); assert.deepEqual([h.rows[0].company, h.rows[0].phones[0]], ["X, Ltd", "919833344444"]);
});
test("nothing goes out without approval; open {company} is refused; sent once", { skip }, async () => {
  const l = await add(asha, { name: "Kiran Shah", email: "kiran@s.in" });
  const { a, m } = await plan(asha, l.id); assert.deepEqual([a.approved, a.open], [0, 1]); assert.equal(await next(), null); assert.equal(f.sent.length, 0);
  await call(asha, "PATCH", `/api/messages/${m.id}`, { subject: "Hi Kiran", body: "नमस्ते Kiran\n{whatsapp}" });
  assert.equal((await call(ravi, "POST", "/api/messages/approve", { ids: [m.id] })).approved, 0);
  assert.equal((await call(asha, "POST", "/api/messages/approve", { ids: [m.id] })).approved, 1);
  const two = await Promise.all([next(), next()]); assert.equal(two.filter((x) => x === "sent").length, 1); assert.equal(f.sent.length, 1);
  const mime = f.sent[0].mime; assert.match(mime, /^To: <kiran@s\.in>/m); assert.match(mime, /List-Unsubscribe: <https:\/\/desk\.example\.com\/stop\//);
  const text = unpack(mime.split(/\r\n--=_[0-9a-f]+(?:\r\n|--)/)[1]); assert.match(text, /नमस्ते Kiran\nTalk on WhatsApp: https:\/\/wa\.me\/919876500000/); assert.match(text, /Stop e-mails/);
  assert.equal((await open(asha, l.id)).lead.stage, "waiting");
  assert.equal((await call(asha, "POST", "/api/drafts", { subject: "a", body: "b", leadIds: [l.id] })).skipped["was already written to"], 1);
});
test("answer in the thread -> Replied, quoted text removed, reminder dropped; own answer stays in the thread", { skip }, async () => {
  const { l, mail } = await mailed(asha, { name: "Tara Sen", company: "Sen", email: "tara@sen.in" });
  f.put({ from: "Other Person <pa@sen.in>", threadId: mail.threadId, text: "Yes, send details.\n\nOn Thu, 24 Dec 2026 at 10:00, Ankit <me@test.in>\nwrote:\n> About Sen" });
  f.put({ from: "stranger@else.com", text: "PRIVATE" });
  assert.equal((await syncReplies()).replies, 1); assert.equal((await syncReplies()).replies, 0);
  const list = await call(asha, "GET", "/api/leads?stage=replied"); assert.deepEqual([list.leads[0].id, list.unread, list.counts.replied], [l.id, 1, 1]);
  const o = await open(asha, l.id); assert.equal(o.messages.at(-1).body, "Yes, send details."); assert.equal((await call(asha, "GET", "/api/leads")).unread, 0);
  assert.equal(await (await db.col("messages")).countDocuments({ body: /PRIVATE/ }), 0);
  const s = await call(asha, "POST", `/api/leads/${l.id}/send`, { channel: "email", body: "Here they are" }); assert.equal(s.status, "sent", s.raw);
  assert.equal(f.sent.at(-1).given, mail.threadId); assert.match(f.sent.at(-1).mime, /In-Reply-To/); assert.doesNotMatch(f.sent.at(-1).mime, /List-Unsub/);
});
test("a new mail from the lead's address counts, automatic answers do not", { skip }, async () => {
  const { l, mail } = await mailed(asha, { name: "Om Das", company: "Das", email: "om@das.in" });
  f.put({ from: "om@das.in", threadId: mail.threadId, subject: "Automatic reply: Hi", text: "I am away" });
  let r = await syncReplies(); assert.deepEqual([r.auto, r.replies], [1, 0]); assert.equal((await open(asha, l.id)).lead.stage, "waiting");
  f.put({ from: "Om <OM@das.in>", subject: "Hello", text: "Call me" }); r = await syncReplies(); assert.equal(r.replies, 1); assert.equal((await open(asha, l.id)).lead.stage, "replied");
});
test("bounce -> Failed, a delay notice is ignored", { skip }, async () => {
  const { l, mail } = await mailed(asha, { name: "Bad Mail", company: "B", email: "bad@b.in" });
  f.put({ from: "mailer-daemon@googlemail.com", threadId: mail.threadId, subject: "Delivery Status Notification (Delay)", text: "x" }); await syncReplies(); assert.equal((await open(asha, l.id)).lead.stage, "waiting");
  f.put({ from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", threadId: mail.threadId, subject: "Delivery Status Notification (Failure)", text: "x" }); await syncReplies();
  const o = await open(asha, l.id); assert.deepEqual([o.lead.stage, o.lead.badEmail], ["failed", "bad@b.in"]);
  assert.equal((await call(asha, "POST", "/api/drafts", { subject: "a", body: "b", leadIds: [l.id] })).skipped["no e-mail address"], 1);
  assert.equal((await call(asha, "PATCH", `/api/leads/${l.id}`, { emails: "good@b.in" })).lead.stage, "new");
});
test("STOP by mail, by link and by button; a deleted one cannot come back", { skip }, async () => {
  const { l, mail } = await mailed(asha, { name: "Stop One", company: "S", email: "s1@s.in" });
  f.put({ from: "s1@s.in", threadId: mail.threadId, text: "Please stop" }); await syncReplies(); assert.equal((await open(asha, l.id)).lead.stop, true);
  const b = await mailed(asha, { name: "Stop Two", company: "S", email: "s2@s.in" }), url = /List-Unsubscribe: <https:\/\/desk\.example\.com([^>]+)>/.exec(b.mail.mime)[1];
  assert.equal((await call("", "GET", url)).status, 200); assert.equal((await open(asha, b.l.id)).lead.stop, false);
  assert.equal((await call("", "POST", `${url.slice(0, -2)}xx`)).status, 404); assert.equal((await call("", "POST", url)).status, 200); assert.equal((await open(asha, b.l.id)).lead.stop, true);
  assert.equal((await call(asha, "POST", `/api/leads/${b.l.id}/send`, { channel: "email", subject: "x", body: "x" })).status, 400);
  await call(asha, "DELETE", `/api/leads/${b.l.id}`); assert.equal((await call(ravi, "POST", "/api/leads", { name: "Again", email: "s2@s.in" })).status, 409);
});
test("daily limit per account, hours, pause", { skip }, async () => {
  await call(boss, "PUT", "/api/admin/settings", { perAccount: 2 });
  const x = await Promise.all([1, 2, 3].map((i) => add(asha, { name: `Lim ${i}`, company: "L", email: `l${i}@l.in` })));
  assert.equal((await call(asha, "PATCH", `/api/leads/${x[2].id}`, { allowed: true })).status, 400);
  await call(asha, "PATCH", `/api/leads/${x[2].id}`, { allowed: true, allowedNote: "yes on the phone" });
  for (const l of x) await plan(asha, l.id);
  assert.equal(await next(NOON + 9 * 3600000), null); // 21:00
  await call(boss, "PUT", "/api/admin/settings", { paused: true }); assert.equal(await next(), null); await call(boss, "PUT", "/api/admin/settings", { paused: false });
  const n = f.sent.length; assert.equal(await next(), "sent"); assert.equal(await worker.sendNext(NOON), null); // pause between two
  assert.equal(await next(), "sent"); assert.equal(await next(), null); assert.equal(f.sent.length, n + 2); // also an Allowed lead waits
  assert.equal(await next(NOON + DAY), "sent");
  assert.equal((await call(boss, "PUT", "/api/admin/settings", { perAccount: 31 })).status, 400); await call(boss, "PUT", "/api/admin/settings", { perAccount: 30 });
});
test("one reminder after 4 days, then closed; an answer still opens it", { skip }, async () => {
  const { l, mail } = await mailed(asha, { name: "Quiet Man", company: "Q", email: "q@q.in" }), leads = await db.col("leads"), old = (d) => leads.updateOne({ _id: l.id }, { $set: { lastOutAt: new Date(Date.now() - d * DAY).toISOString() } });
  assert.equal(await worker.remind(), 0); await old(5); assert.equal(await worker.remind(), 1); assert.equal(await worker.remind(), 0); assert.equal(await next(), "sent"); assert.equal(f.sent.at(-1).given, mail.threadId);
  await old(5); assert.equal(await worker.remind(), 0); await old(8); assert.equal(await worker.closeQuiet(), 1); assert.equal((await open(asha, l.id)).lead.stage, "closed");
  f.put({ from: "q@q.in", threadId: mail.threadId, text: "Sorry, late. Yes!" }); await syncReplies(); assert.equal((await open(asha, l.id)).lead.stage, "replied");
});
test("unclear failure is never sent again; limit of Google waits; lost login is shown", { skip }, async () => {
  const l = await add(asha, { name: "Err One", company: "E", email: "e1@e.in" }); await plan(asha, l.id);
  f.sendError = { c: 503, m: "backend" }; assert.equal(await next(), "failed"); f.sendError = null; assert.equal(await next(), null);
  const b = await add(asha, { name: "Err Two", company: "E", email: "e2@e.in" }); await plan(asha, b.id);
  f.sendError = { c: 429, m: "User-rate limit exceeded" }; assert.equal(await next(), "later"); f.sendError = null; assert.ok((await (await db.col("mailboxes")).findOne({ _id: "me@test.in" })).nextAt > Date.now()); assert.equal(await next(), "sent");
  await (await db.col("messages")).insertOne({ _id: "crash", leadId: b.id, owner: "x", status: "sending", claimedAt: new Date(NOON - 10 * 60000).toISOString() }); await next(); assert.equal((await (await db.col("messages")).findOne({ _id: "crash" })).status, "failed");
});
test("WhatsApp: signature, answer saved, auto answer once, 24 h answer, template only for allowed", { skip }, async () => {
  assert.equal((await call("", "GET", "/hooks/whatsapp?hub.mode=subscribe&hub.verify_token=vv&hub.challenge=77")).raw, "77"); assert.equal((await call("", "GET", "/hooks/whatsapp?hub.mode=subscribe&hub.verify_token=no")).status, 403);
  await call(boss, "PUT", "/api/admin/settings", { waAutoReplyOn: true, waAutoReply: "Thanks!" });
  const l = await add(asha, { name: "Wa Lead", company: "W", email: "w@w.in", phone: "9844455555" });
  const hook = async (value, ok = true) => { const raw = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "555" }, ...value } }] }] }); return (await fetch(`${base}/hooks/whatsapp`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${crypto.createHmac("sha256", ok ? "app" : "bad").update(raw).digest("hex")}` }, body: raw })).status; };
  const msg = (id, from, body) => ({ messages: [{ id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } }], contacts: [{ wa_id: from, profile: { name: "New Person" } }] });
  assert.equal(await hook(msg("a", "919844455555", "Hi"), false), 403);
  assert.equal((await call(asha, "POST", `/api/leads/${l.id}/send`, { channel: "whatsapp", body: "x" })).status, 400);
  assert.equal(await hook(msg("a", "919844455555", "Hi")), 200); assert.equal(await hook(msg("a", "919844455555", "Hi")), 200); assert.equal(await hook(msg("b", "917000000001", `Hello (Ref ${l.ref})`)), 200);
  const o = await open(asha, l.id); assert.equal(o.lead.stage, "replied"); assert.equal(o.messages.filter((m) => m.dir === "in").length, 2); assert.equal(f.wa.length, 1); assert.ok(o.waOpen); assert.ok(o.lead.phones.includes("917000000001"));
  assert.equal((await call(asha, "POST", `/api/leads/${l.id}/send`, { channel: "whatsapp", body: "Hello {first_name}" })).status, "sent"); assert.equal(f.wa.at(-1).text.body, "Hello Wa");
  await hook({ statuses: [{ id: "wamid.2", status: "read" }] }); assert.equal((await open(asha, l.id)).messages.at(-1).wa, "read");
  assert.equal(await hook(msg("c", "917000000009", "Who are you")), 200); assert.equal((await call(boss, "GET", "/api/leads?q=New%20Person")).leads.length, 1);
  assert.equal((await call(asha, "POST", "/api/whatsapp/campaign", { name: "offer_1", lang: "en", params: ["{first_name}"] })).made, 0);
  await call(asha, "PATCH", `/api/leads/${l.id}`, { allowed: true, allowedNote: "yes" }); assert.equal((await call(asha, "POST", "/api/whatsapp/campaign", { name: "offer_1", lang: "en", params: ["{first_name}"] })).made, 1);
  assert.equal(await next(), "sent"); assert.equal(f.wa.at(-1).template.components[0].parameters[0].text, "Wa");
});
test("one-click WhatsApp and an answer typed in by hand", { skip }, async () => {
  const l = await add(ravi, { name: "Hand", company: "H", phone: "9855566666" }), land = await add(ravi, { name: "Landline", company: "H", phone: "022 26543210" });
  assert.equal(land.mobile, null); let w = await call(ravi, "GET", "/api/whatsapp/list"); assert.deepEqual(w.leads.map((x) => x.id), [l.id]);
  await call(ravi, "POST", `/api/leads/${l.id}/log`, { channel: "whatsapp", dir: "out", body: "Hello" }); w = await call(ravi, "GET", "/api/whatsapp/list"); assert.deepEqual([w.leads.length, w.today], [0, 1]);
  await call(ravi, "POST", `/api/leads/${l.id}/log`, { channel: "whatsapp", dir: "in", body: "ok yes" }); assert.equal((await open(ravi, l.id)).lead.stage, "replied");
});
test("one e-mail for everybody: once each, missing details get a neutral word, a new text reaches the line", { skip }, async () => {
  await (await db.col("leads")).updateMany({ stage: "new" }, { $set: { stage: "closed" } });
  assert.equal((await call(boss, "POST", "/api/send-all", {})).status, 400); // nothing written yet
  const mk = (n, x = {}) => add(asha, { name: `All ${n}`, company: "Co", email: `all${n}@a.in`, ...x });
  const a = await mk(1), b = await add(asha, { company: "Only Co", email: "all2@a.in" }), phone = await add(asha, { name: "P", phone: "9811100011" }), s = await mk(4), noCo = await mk(5, { company: "" }), al = await mk(6);
  await call(asha, "PATCH", `/api/leads/${s.id}`, { stop: true }); await call(asha, "PATCH", `/api/leads/${al.id}`, { allowed: true, allowedNote: "yes" });
  assert.equal((await call(asha, "PUT", "/api/mail", { subject: "", body: "x" })).status, 400);
  assert.equal((await call(asha, "PUT", "/api/mail", { subject: "For {company}", body: "Hi {first_name}\n{sender}" })).message.saved, true);
  assert.equal((await call(asha, "GET", "/api/dash")).ready, 4); assert.equal((await call(boss, "GET", "/api/dash")).message.saved, false);
  const two = await Promise.all([1, 2, 3, 4, 5, 6].map(() => call(asha, "POST", "/api/send-all", {}))); assert.equal(two.reduce((n, r) => n + r.planned, 0), 4);
  const msgs = await db.col("messages"), line = () => msgs.find({ campaign: true, status: "approved" }).toArray(); assert.equal((await line()).length, 4);
  const of = async (l) => (await line()).find((m) => m.leadId === l.id); assert.equal((await of(b)).body, "Hi there\nAnkit"); assert.equal((await of(noCo)).subject, "For your company");
  assert.equal((await call(asha, "PUT", "/api/mail", { subject: "New {company}", body: "Hey {first_name}" })).message.changed, 4); assert.equal((await of(a)).subject, "New Co");
  await call(boss, "PUT", "/api/admin/settings", { perAccount: 2 }); assert.equal(await next(), "sent"); assert.equal(await next(), "sent"); assert.equal(await next(), null);
  await call(boss, "PUT", "/api/admin/settings", { perAccount: 30 });
  const d = await call(asha, "GET", "/api/dash"); assert.deepEqual([d.ready, d.inLine], [0, 2]); assert.equal((await call(asha, "POST", "/api/send-all", {})).planned, 0);
  assert.equal((await call(asha, "POST", "/api/send-all/cancel")).cancelled, 2); assert.equal((await call(asha, "POST", "/api/send-all", { ids: [noCo.id, phone.id, a.id] })).planned, 1);
  const list = await call(asha, "GET", "/api/leads?stage=new"); assert.equal(list.leads.find((l) => l.id === noCo.id).mail.status, "approved"); assert.equal((await call(asha, "GET", "/api/leads?stage=waiting,closed,failed")).leads.every((l) => l.stage !== "new"), true);
  // automatic: a new lead joins the line by itself
  assert.equal((await call(asha, "PUT", "/api/mail", { auto: true })).planned, 1); assert.equal((await call(asha, "POST", "/api/leads", { name: "Auto", email: "auto@a.in" })).planned, 1);
  assert.equal((await call(asha, "POST", "/api/leads/import", { text: "Name\tEmail\nAuto Two\tauto2@a.in", save: true })).planned, 1); await call(asha, "PUT", "/api/mail", { auto: false }); assert.equal((await add(asha, { name: "By hand", email: "hand@a.in" })).stage, "new"); assert.equal((await call(asha, "GET", "/api/dash")).ready, 1);
});
test("dashboard: numbers, last 14 days, auto mail off empties the line", { skip }, async () => {
  const dash = () => call(ravi, "GET", "/api/dash"), z = (await dash()).stats;
  await call(ravi, "PUT", "/api/mail", { subject: "S", body: "B" });
  const one = await add(ravi, { name: "Num One", email: "one@num.in" }), two = await add(ravi, { name: "Num Two", email: "two@num.in" }), more = await add(ravi, { name: "Num Three", email: "three@num.in" });
  assert.equal((await call(ravi, "PUT", "/api/mail", { auto: true })).planned >= 3, true);
  await (await db.col("messages")).deleteMany({ campaign: true, status: "approved", leadId: { $nin: [one.id, two.id, more.id] } });
  assert.equal(await next(), "sent"); assert.equal(await next(), "sent");
  await call(ravi, "POST", `/api/leads/${one.id}/log`, { channel: "phone", dir: "in", body: "yes" });
  await (await db.col("messages")).updateOne({ leadId: two.id, kind: "first" }, { $set: { at: new Date(Date.now() - 3 * DAY).toISOString() } });
  let d = await dash(); assert.deepEqual([d.message.auto, d.inLine, d.stats.mails - z.mails, d.stats.replied - z.replied, d.stats.days.length], [true, 1, 2, 1, 14]);
  assert.equal(d.stats.days.at(-1).day, worker.dayOf(Date.now())); assert.equal(d.stats.days.at(-1).sent - z.days.at(-1).sent, 1); assert.equal(d.stats.days.at(-1).replies - z.days.at(-1).replies, 1); assert.equal(d.stats.days.at(-4).sent - z.days.at(-4).sent, 1); assert.ok(d.stats.rate > 0 && d.stats.rate <= 1);
  assert.equal((await call(ravi, "PUT", "/api/mail", { auto: false, takeBack: true })).cancelled, 1); d = await dash(); assert.deepEqual([d.message.auto, d.inLine], [false, 0]); assert.equal((await open(ravi, more.id)).lead.stage, "new"); assert.equal(await next(), null);
  assert.equal((await call(ravi, "PUT", "/api/mail", { auto: true })).planned, d.ready); await call(ravi, "PUT", "/api/mail", { auto: false, takeBack: true });
  assert.equal((await call(ravi, "POST", "/api/leads/delete", { ids: [one.id, two.id, more.id] })).deleted, 3);
});
test("an unclear failure is not in \"Send to all\"; test mail is no lead", { skip }, async () => {
  const l = await add(asha, { name: "Unclear", company: "U", email: "unclear@u.in" }); await call(asha, "POST", "/api/send-all", { ids: [l.id] });
  f.sendError = { c: 503, m: "backend" }; assert.equal(await next(), "failed"); f.sendError = null;
  await call(asha, "POST", "/api/send-all", {}); assert.equal(await (await db.col("messages")).countDocuments({ leadId: l.id, status: "approved" }), 0); assert.equal((await call(asha, "POST", "/api/send-all", { ids: [l.id] })).planned, 1);
  const n = (await call(asha, "GET", "/api/leads")).total, t = await call(asha, "POST", "/api/mail/test", { to: "me@own.in", subject: "S {company}", body: "B" }); assert.equal(t.to, "me@own.in"); assert.match(f.sent.at(-1).mime, /^To: <me@own\.in>/m); assert.equal((await call(asha, "GET", "/api/leads")).total, n); assert.equal((await call(asha, "POST", "/api/mail/test", { to: "nope", subject: "S", body: "B" })).status, 400);
});
test("without login only on this computer; with a public address the login stays", { skip }, async () => {
  assert.equal((await call("", "GET", "/api/dash")).status, 401); assert.equal((await call("", "GET", "/")).head.get("location"), "/login");
  const off = (env) => require("child_process").execFileSync(process.execPath, ["-p", "require('./src/config').loginOff"], { cwd: path.join(__dirname, ".."), env: { ...process.env, PUBLIC_URL: "", RENDER_EXTERNAL_URL: "", LOGIN: "", ...env } }).toString().trim();
  assert.deepEqual([off({}), off({ LOGIN: "on" }), off({ RENDER: "true" }), off({ RENDER_EXTERNAL_URL: "https://a.onrender.com" }), off({ PUBLIC_URL: "https://a.in" }), off({ RAILWAY_ENVIRONMENT_NAME: "production", PUBLIC_URL: "http://localhost:5000", LOGIN: "off" })], ["true", "false", "false", "false", "false", "false"]);
  const p = PORT + 700, s2 = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), env: { ...process.env, PUBLIC_URL: "", RENDER_EXTERNAL_URL: "", LOGIN: "", PORT: String(p) }, stdio: "ignore" });
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${p}/healthz`)).ok) break; } catch (e) { /* starts */ } await new Promise((r) => setTimeout(r, 100)); }
    const ask = (host) => new Promise((done, no) => require("http").get({ host: "127.0.0.1", port: p, path: "/api/dash", headers: { host } }, (r) => { r.resume(); done(r.statusCode); }).on("error", no));
    assert.equal(await ask(`localhost:${p}`), 200); assert.equal(await ask("evil.example.com"), 403);
    const other = Object.values(require("os").networkInterfaces()).flat().find((x) => x.family === "IPv4" && !x.internal); if (other) await assert.rejects(fetch(`http://${other.address}:${p}/healthz`));
  } finally { s2.kill(); }
});
test("bulk upload: preview, save, never twice, stopped people stay out, delete many", { skip }, async () => {
  const file = require("fs").readFileSync(path.join(__dirname, "files/scraper.xlsx")), up = async (who, q, b = file) => { const r = await fetch(`${base}/api/leads/file${q}`, { method: "POST", headers: { cookie: who, "content-type": "application/octet-stream" }, body: b }); return { status: r.status, ...(await r.json()) }; };
  await (await db.col("leads")).deleteMany({ keys: "e:info@jaintex.in" });
  await (await db.col("blocked")).insertOne({ _id: "e:wei@tanlabs.sg" });
  const had = (await call(asha, "GET", "/api/leads")).total, p = await up(asha, ""); assert.deepEqual([p.total, p.good, p.mail, p.skipped, p.others, p.stop], [4, 1, 1, 1, 1, 1]); assert.equal((await call(asha, "GET", "/api/leads")).total, had);
  await call(asha, "PATCH", `/api/leads/${(await add(asha, { name: "x", email: "tmp@t.in" })).id}`, { stop: true });
  const s = await up(asha, "?save=1&other=1"); assert.equal(s.added, 2); const again = await up(asha, "?save=1&other=1"); assert.deepEqual([again.added, again.twice], [0, 2]); assert.equal((await up(ravi, "")).good, 0);
  const jain = (await call(asha, "GET", "/api/leads?q=Jain%20%26")).leads[0]; assert.deepEqual([jain.stage, jain.emails.length], ["new", 3]); assert.equal((await call(asha, "POST", "/api/send-all", { ids: [jain.id] })).planned, 3);
  const big = Buffer.from("Name,Email\n" + Array.from({ length: 4000 }, (_, i) => `Big ${i},big${i % 3990}@big.in`).join("\n")), t = Date.now(), b = await up(asha, "?save=1", big); assert.deepEqual([b.added, b.twice], [3990, 10]); assert.ok(Date.now() - t < 15000);
  assert.equal((await up(asha, "", Buffer.from("nothing here\0"))).status, 400); assert.equal((await up("", "")).status, 401);
  const ids = (await call(asha, "GET", "/api/leads?q=big.in&limit=500")).leads.map((l) => l.id); assert.equal((await call(ravi, "POST", "/api/leads/delete", { ids })).deleted, 0); assert.equal((await call(asha, "POST", "/api/leads/delete", { ids })).deleted, 500);
  await (await db.col("leads")).deleteMany({ emails: /big\.in$/ });
});
test("Railway: reachable from outside, login on, own address known, localhost from the old .env ignored", { skip }, async () => {
  const p = PORT + 900, s = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), env: { ...process.env, PUBLIC_URL: "http://localhost:5000", RENDER_EXTERNAL_URL: "", LOGIN: "off", RAILWAY_ENVIRONMENT_NAME: "production", RAILWAY_PUBLIC_DOMAIN: "desk.up.railway.app", PORT: String(p) }, stdio: ["ignore", "pipe", "ignore"] });
  let log = ""; s.stdout.on("data", (d) => { log += d; });
  try {
    for (let i = 0; i < 100 && !log.includes("WhatsApp"); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(log, /Redirect address for Google: https:\/\/desk\.up\.railway\.app\/api\/gmail\/callback/);
    const out = Object.values(require("os").networkInterfaces()).flat().find((x) => x.family === "IPv4" && !x.internal)?.address || "127.0.0.1", u = `http://${out}:${p}`;
    assert.equal((await fetch(`${u}/healthz`)).status, 200); assert.equal((await fetch(`${u}/api/dash`)).status, 401); assert.equal((await fetch(u, { redirect: "manual" })).headers.get("location"), "/login");
  } finally { s.kill(); }
});
test("deleted user: leads go to the admin; password change ends the login", { skip }, async () => {
  const u = (await call(boss, "GET", "/api/admin/users")).users.find((x) => x.username === "ravi"); assert.equal(u.replied, 1);
  await call(boss, "PATCH", `/api/admin/users/${u.id}`, { password: "other-pass-9" }); assert.equal((await call(ravi, "GET", "/api/leads")).status, 401);
  assert.equal((await call(boss, "DELETE", `/api/admin/users/${u.id}`)).moved, 2);
});
test("lost Google login pauses the mails and is shown to the admin", { skip }, async () => {
  const l = await add(asha, { name: "Last", company: "Z", email: "z@z.in" }); await plan(asha, l.id);
  f.tokenError = "invalid_grant"; assert.equal((await call(asha, "POST", "/api/sync")).status, 502);
  assert.equal(await next(), null); const g = await gmail.status(); assert.equal(g.connected, false); assert.match(g.problem, /Testing/);
});

test("several accounts: added on the dashboard, take turns, each has its own limit, a conversation stays with its account", { skip }, async () => {
  assert.equal((await call(asha, "GET", "/api/admin/mailboxes")).status, 403);
  assert.equal((await call(boss, "PUT", "/api/admin/google-app", { id: "panel-id.apps", secret: "" })).status, 400);
  assert.equal((await call(boss, "PUT", "/api/admin/google-app", { id: "panel-id.apps", secret: "panel-secret" })).status, 200);
  const addBox = async (email) => { f.me = email; const c = await call(boss, "GET", "/api/gmail/connect"), to = new URL(c.head.get("location")), ck = c.head.get("set-cookie").split(";")[0]; assert.equal(to.searchParams.get("client_id"), "panel-id.apps"); assert.equal((await call(`${boss}; ${ck}`, "GET", `/api/gmail/callback?code=x&state=${to.searchParams.get("state")}`)).head.get("location"), "/?gmail=ok#accounts"); };
  await addBox("two@test.in"); await addBox("three@test.in"); await addBox("me@test.in"); // the last one had lost its login
  const list = await call(boss, "GET", "/api/admin/mailboxes"); assert.deepEqual(list.accounts.map((a) => a.email), ["me@test.in", "two@test.in", "three@test.in"]); assert.doesNotMatch(list.raw, /panel-secret|refresh|clientSecret/);
  await (await db.col("messages")).deleteMany({});
  await call(boss, "PUT", "/api/admin/settings", { perAccount: 2 });
  const leads = []; for (let i = 1; i <= 8; i++) leads.push(await add(boss, { name: `Box ${i}`, company: "B", email: `box${i}@b.in` }));
  await call(boss, "PUT", "/api/mail", { subject: "S", body: "B" }); await call(boss, "POST", "/api/send-all", { ids: leads.map((l) => l.id) });
  const n = f.sent.length; for (let i = 0; i < 6; i++) assert.equal(await next(), "sent"); assert.equal(await next(), null);
  const mine = f.sent.slice(n); for (const who of ["me@test.in", "two@test.in", "three@test.in"]) assert.equal(mine.filter((m) => m.by === who).length, 2);
  assert.deepEqual([(await call(boss, "GET", "/api/dash")).limits.used, (await call(boss, "GET", "/api/dash")).limits.total], [6, 6]);
  // the next day: the reminder leaves from the account of the first e-mail, and the answer is found there
  const first = mine.find((m) => m.by === "three@test.in"), to = first.payload.headers.find((h) => h.name === "To").value, l = leads.find((x) => x.emails[0] === to);
  await (await db.col("leads")).updateOne({ _id: l.id }, { $set: { lastOutAt: new Date(Date.now() - 5 * DAY).toISOString() } });
  await (await db.col("messages")).deleteMany({ status: "approved" }); assert.equal(await worker.remind(), 1);
  await call(boss, "PATCH", "/api/admin/mailboxes/three%40test.in", { on: false }); assert.equal(await next(NOON + DAY), null); // switched off: it waits
  await call(boss, "PATCH", "/api/admin/mailboxes/three%40test.in", { on: true }); assert.equal(await next(NOON + DAY), "sent"); assert.deepEqual([f.sent.at(-1).by, f.sent.at(-1).given], ["three@test.in", first.threadId]);
  f.put({ from: to, owner: "three@test.in", threadId: first.threadId, text: "Yes" }); await syncReplies(); assert.equal((await open(boss, l.id)).lead.stage, "replied");
  const n2 = f.sent.length; assert.equal((await call(boss, "POST", `/api/leads/${l.id}/send`, { channel: "email", body: "Thanks" })).status, "sent"); assert.equal(f.sent.length, n2 + 1); assert.equal(f.sent.at(-1).by, "three@test.in");
  await call(boss, "DELETE", "/api/admin/mailboxes/three%40test.in"); const gone = await call(boss, "POST", `/api/leads/${l.id}/send`, { channel: "email", body: "x" }); assert.equal(gone.status, 502); assert.match(gone.error, /three@test\.in is not connected/);
  await call(boss, "PUT", "/api/admin/settings", { perAccount: 30 });
});
test("the account of the older version is taken over", { skip }, async () => {
  const old = (() => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", crypto.scryptSync("sec", "lead-desk-gmail", 32), iv), d = Buffer.concat([c.update("r:old@test.in"), c.final()]); return [iv, c.getAuthTag(), d].map((b) => b.toString("base64")).join("."); })();
  await (await db.col("mailboxes")).deleteMany({}); await db.setMeta("gmail", { email: "old@test.in", refresh: old, problem: null });
  await (await db.col("messages")).insertOne({ _id: "oldmail", leadId: "z", channel: "email", dir: "out", status: "sent" });
  const out = await new Promise((done, no) => require("child_process").execFile(process.execPath, ["-e", "const m=require('./src/services/mailboxes'),db=require('./src/db');(async()=>{const l=await m.list();console.log(JSON.stringify([l.map(x=>x._id),await m.unlock(l[0].refresh),l[0].problem]));await db.close()})()"], { cwd: path.join(__dirname, ".."), env: process.env }, (e, so) => (e ? no(e) : done(so))));
  assert.deepEqual(JSON.parse(out), [["old@test.in"], "r:old@test.in", null]);
  assert.equal((await (await db.col("messages")).findOne({ _id: "oldmail" })).mailbox, "old@test.in");
});
test("stop link off: a plain e-mail without bulk headers, STOP by reply is still offered", { skip }, async () => {
  f.tokenError = null;
  const box = await db.col("mailboxes"); await box.updateMany({}, { $set: { problem: null } });
  if (!(await box.findOne({ _id: "me@test.in" }))) { const c = await call(boss, "GET", "/api/gmail/connect"), to = new URL(c.head.get("location")), ck = c.head.get("set-cookie").split(";")[0]; await call(`${boss}; ${ck}`, "GET", `/api/gmail/callback?code=x&state=${to.searchParams.get("state")}`); }
  await box.deleteMany({ _id: { $ne: "me@test.in" } });
  await call(boss, "PUT", "/api/admin/settings", { stopLink: false, paused: false });
  const l = await add(boss, { name: "Plain Mail", company: "P", email: "plain@p.in" }); await plan(boss, l.id);
  assert.equal(await next(), "sent"); const mime = f.sent.at(-1).mime;
  assert.match(mime, /^To: <plain@p\.in>/m); assert.doesNotMatch(mime, /List-Unsub|multipart|text\/html/);
  const text = unpack(mime); assert.match(text, /Reply "STOP"/); assert.doesNotMatch(text, /\/stop\//);
});
test("the admin sets signature and last line; the last line can be changed but not removed", { skip }, async () => {
  await call(boss, "PUT", "/api/admin/settings", { signature: "Ankit, Meerut", footer: "Reply NO and I stop." });
  const l = await add(boss, { name: "Foot Line", company: "F", email: "foot@f.in" }); await plan(boss, l.id); assert.equal(await next(), "sent");
  const text = unpack(f.sent.at(-1).mime); assert.match(text, /About F\n\nAnkit, Meerut\n\n--\nReply NO and I stop\./);
  await call(boss, "PUT", "/api/admin/settings", { footer: "  " }); assert.match((await call(boss, "GET", "/api/dash")).footer, /Reply "STOP"/);
});

test("auto WhatsApp: only Allowed leads, once each, off again when the template is refused", { skip }, async () => {
  const auto = (on, who = boss) => call(who, "POST", "/api/whatsapp/auto", { on, name: "offer_auto", lang: "en", params: ["{first_name}"] });
  const yes = await add(boss, { name: "Yash Rao", phone: "9876500011" }), no = await add(boss, { name: "Noor Ali", phone: "9876500012" });
  await call(boss, "PATCH", `/api/leads/${yes.id}`, { allowed: true, allowedNote: "said yes" });
  assert.equal((await auto(true, asha)).status, 403);
  assert.equal((await auto(true)).status, 200);
  const q = async (id) => (await db.col("messages")).find({ leadId: id, channel: "whatsapp" }).toArray();
  assert.equal((await q(yes.id)).length, 1); assert.equal((await q(no.id)).length, 0);
  const waauto = require("../src/services/waauto");
  assert.equal(await waauto.plan(), 0);
  await auto(false); assert.equal((await q(yes.id))[0].status, "cancelled");
  await auto(true); await waauto.fail("template missing"); assert.equal((await waauto.get()).on, false);
  assert.equal((await q(yes.id)).filter((m) => m.status === "approved").length, 0);
});

test("a lead with three addresses: each gets the e-mail, one dead address does not stop the others", { skip }, async () => {
  await (await db.col("messages")).updateMany({ status: "approved" }, { $set: { status: "cancelled" } });
  const l = await add(boss, { name: "Tara Sen", email: "tara@one.example.com, tara@two.example.com,tara@three.example.com" });
  await call(boss, "PUT", "/api/mail", { subject: "Hi {first_name}", body: "Hello" });
  const d = await call(boss, "POST", "/api/send-all", { ids: [l.id] });
  assert.deepEqual([d.planned, d.leads], [3, 1], d.raw);
  const before = f.sent.length;
  for (let i = 0; i < 3; i++) assert.equal(await next(), "sent");
  assert.equal(f.sent.length - before, 3);
  const mine = await (await db.col("messages")).find({ leadId: l.id, channel: "email" }).toArray();
  assert.deepEqual(mine.map((x) => x.to).sort(), ["tara@one.example.com", "tara@three.example.com", "tara@two.example.com"]);
  assert.equal(new Set(mine.map((x) => x.mailbox)).size, 1);
});

test("AI rewrite: your own text for the first block, then a new wording; a wrong answer is never sent", { skip }, async () => {
  let calls = 0, reply = () => ({ subject: "Hello {first_name}", body: "A new way to say it for {company}" });
  const ai = require("http").createServer((req, res) => { req.resume().on("end", () => { calls++; res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: "```json\n" + JSON.stringify(reply()) + "\n```" } }] })); }); });
  await new Promise((r) => ai.listen(0, "127.0.0.1", r));
  process.env.AI_API_URL = `http://127.0.0.1:${ai.address().port}/`;
  try {
    const rewrite = require("../src/services/rewrite");
    const own = { subject: "Hi {first_name}", body: "About {company}, 2 minutes" };
    assert.equal(await rewrite.template("u1", own), null);
    await rewrite.save({ on: true, provider: "gemini", key: "k-test", every: 5 });
    assert.equal((await rewrite.get()).hasKey, true);
    for (let i = 0; i < 5; i++) { assert.deepEqual(await rewrite.template("u1", own), own); await rewrite.used("u1"); }
    assert.deepEqual(await rewrite.template("u1", own), own); // the number "2" is missing: refused
    assert.ok((await rewrite.get()).problem);
    reply = () => ({ subject: "Hello {first_name}", body: "Regarding {company}: 2 minutes" });
    await db.setMeta("rewrite-u1", { retryAt: 0 });
    assert.equal((await rewrite.template("u1", own)).body, "Regarding {company}: 2 minutes");
    assert.equal(calls, 2);
    assert.equal((await call(asha, "GET", "/api/admin/ai")).status, 403);
    await rewrite.save({ on: false });
  } finally { delete process.env.AI_API_URL; ai.close(); }
});

test("Send to all with AI rewrite: the sixth lead gets the new wording", { skip }, async () => {
  const ai = require("http").createServer((req, res) => { req.resume().on("end", () => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ subject: "Hey {first_name}", body: "Second wording here" }) } }] })); }); });
  await new Promise((r) => ai.listen(0, "127.0.0.1", r));
  process.env.AI_API_URL = `http://127.0.0.1:${ai.address().port}/`;
  const rewrite = require("../src/services/rewrite");
  try {
    await (await db.col("messages")).updateMany({ status: "approved" }, { $set: { status: "cancelled" } });
    await (await db.col("messages")).updateMany({}, { $unset: { day: "" } });
    await call(boss, "PUT", "/api/mail", { subject: "Hi {first_name}", body: "First wording here" });
    await rewrite.save({ on: true, provider: "groq", key: "k", every: 5 });
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push((await add(boss, { name: `Rew ${i}`, email: `rew${i}@ai.example.com` })).id);
    assert.equal((await call(boss, "POST", "/api/send-all", { ids })).planned, 6);
    const start = f.sent.length;
    for (let i = 0; i < 6; i++) assert.equal(await next(), "sent");
    const text = f.sent.slice(start).map((x) => x.mime);
    assert.equal(text.filter((m) => /Subject: Hi /.test(m)).length, 5);
    assert.match(text[5], /Subject: Hey /);
    const last = await (await db.col("messages")).find({ leadId: { $in: ids }, subject: /^Hey / }).toArray();
    assert.equal(last.length, 1);
  } finally { await rewrite.save({ on: false }); delete process.env.AI_API_URL; ai.close(); }
});

// ---- 3.0: the daily limit, bounces and account trouble ----
const quiet = async () => { await (await db.col("messages")).updateMany({ status: "approved" }, { $set: { status: "cancelled" } }); await (await db.col("messages")).updateMany({}, { $unset: { day: "" } }); await (await db.col("meta")).deleteMany({ gone: true }); };
test("deleting leads does not free the daily limit of an account", { skip }, async () => {
  await quiet(); await call(boss, "PUT", "/api/admin/settings", { perAccount: 2 });
  const today = Date.now(), a = await add(boss, { name: "Del One", email: "d1@del.in" }), b = await add(boss, { name: "Del Two", email: "d2@del.in" }), c = await add(boss, { name: "Del Three", email: "d3@del.in" });
  for (const l of [a, b, c]) await plan(boss, l.id, "Hi", "Hello");
  assert.equal(await next(), "sent"); assert.equal(await next(), "sent"); assert.equal(await next(), null);
  await (await db.col("messages")).updateMany({ leadId: { $in: [a.id, b.id] } }, { $set: { day: worker.dayOf(NOON) } });
  await call(boss, "POST", "/api/leads/delete", { ids: [a.id, b.id] });
  assert.equal(await next(), null); assert.equal((await worker.today(today)).byBox["me@test.in"], 2);
  await call(boss, "PUT", "/api/admin/settings", { perAccount: 30 });
});
test("trouble with the Gmail account is not the lead's fault: the e-mail waits", { skip }, async () => {
  await quiet(); const l = await add(boss, { name: "Acc Trouble", email: "acc@t.in" }); await plan(boss, l.id, "Hi", "Hello");
  f.sendError = { c: 403, m: "Mail service not enabled", r: "forbidden" }; assert.equal(await next(), "later"); f.sendError = null;
  assert.equal((await open(boss, l.id)).lead.stage, "new"); assert.equal(await next(), "sent");
});
test("\"limit reached\" and \"blocked as spam\" are no dead addresses", { skip }, async () => {
  await quiet();
  const back = async (n, text) => { const { l, mail } = await mailed(boss, { name: n, company: "C", email: `${n.toLowerCase()}@bb.in` }); f.put({ from: "mailer-daemon@googlemail.com", threadId: mail.threadId, subject: "Delivery Status Notification (Failure)", text }); await syncReplies(); return open(boss, l.id); };
  const lim = await back("Limita", "You have reached a limit for sending mail. Your message was not sent.");
  assert.deepEqual([lim.lead.badEmail || null, lim.lead.stage], [null, "new"]); assert.match(lim.messages.find((m) => m.dir === "out").error, /limit/i);
  assert.ok((await (await db.col("mailboxes")).findOne({ _id: "me@test.in" })).nextAt > Date.now() + 20 * 3600000);
  assert.equal((await call(boss, "POST", "/api/send-all", { ids: [lim.lead.id] })).planned, 1); await quiet();
  const sp = await back("Blocka", "Message blocked. Your message to blocka@bb.in has been blocked. The response was: 550 5.7.1 this message is likely unsolicited mail");
  assert.deepEqual([sp.lead.badEmail || null, sp.lead.stage], [null, "failed"]); assert.match(sp.messages.find((m) => m.kind === "bounce").body, /spam/i);
  const dead = await back("Deada", "Address not found. 550 5.1.1 The email account does not exist"); assert.equal(dead.lead.badEmail, "deada@bb.in");
});
test("STOP above a long signature counts", { skip }, async () => {
  await quiet(); const { l, mail } = await mailed(boss, { name: "Long Sign", company: "L", email: "long@sign.in" });
  f.put({ from: "long@sign.in", threadId: mail.threadId, text: `Stop.\n\nRegards\n${"Confidential: this message is only for the person it was written to. ".repeat(6)}` }); await syncReplies();
  assert.equal((await open(boss, l.id)).lead.stop, true);
});
test("an address whose domain does not exist is not mailed; the lead's other address still is", { skip }, async () => {
  await quiet(); const n = f.sent.length;
  const a = await add(boss, { name: "No Domain", email: "x@dead.invalid" }), b = await add(boss, { name: "Half Dead", email: "x2@dead.invalid, ok@alive.in" });
  await call(boss, "PUT", "/api/mail", { subject: "Hi", body: "Hello" }); assert.equal((await call(boss, "POST", "/api/send-all", { ids: [a.id, b.id] })).planned, 3);
  assert.equal(await next(), "sent"); assert.equal(await next(), null); assert.equal(f.sent.length, n + 1); assert.match(f.sent.at(-1).mime, /^To: <ok@alive\.in>/m);
  const o = (await open(boss, a.id)).lead; assert.deepEqual([o.stage, o.badEmail], ["failed", "x@dead.invalid"]); assert.equal((await open(boss, b.id)).lead.stage, "waiting");
  assert.equal((await worker.today(NOON)).byBox["me@test.in"], 1); // the two dead ones do not use up the limit
});
test("pause between two e-mails of one account: 20 seconds, an old setting in minutes does not count", { skip }, async () => {
  await quiet(); await db.setMeta("settings", { gapMin: 3, gapMax: 8 }); const box = await db.col("mailboxes");
  const ids = []; for (const i of [1, 2]) ids.push((await add(boss, { name: `Gap ${i}`, email: `gap${i}@gap.in` })).id);
  await call(boss, "POST", "/api/send-all", { ids }); await box.updateMany({}, { $set: { nextAt: 0 } });
  assert.equal(await worker.sendNext(NOON), "sent"); assert.equal(await worker.sendNext(NOON + 19000), null); assert.equal(await worker.sendNext(NOON + 20000), "sent");
  assert.equal((await call(boss, "PUT", "/api/admin/settings", { gapMinSec: 5 })).status, 400); assert.deepEqual((await call(boss, "GET", "/api/dash")).gap, [20, 20]);
});
