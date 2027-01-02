/** WhatsApp hidden (the normal case): no page, no sending, the saved number is kept. Also: the format of the e-mail and the domain check. */
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("child_process");
const path = require("path");
const URI = process.env.TEST_MONGODB_URI, skip = URI ? false : "TEST_MONGODB_URI is not set";
const PORT = 7000 + (process.pid % 300);
Object.assign(process.env, { MONGODB_URI: URI || "", MONGODB_DB: `hidden_test_${process.pid}`, PORT: String(PORT), PUBLIC_URL: "https://mail.example.com", ADMIN_USER: "boss", ADMIN_PASSWORD: "boss-password-1", WHATSAPP: "", WA_TOKEN: "t", WA_PHONE_NUMBER_ID: "555", WA_API_URL: "http://127.0.0.1:1/wa", WORKER: "off", RENDER: "" });
const db = require("../src/db"), domain = require("../src/services/domain"), gmail = require("../src/services/gmail"), { fill } = require("../src/services/fill");
let srv, cookie, log = "";
const call = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { cookie: cookie || "", ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }), raw = await r.text(); let j = {}; try { j = JSON.parse(raw); } catch (e) { /* page */ } return { status: r.status, raw, head: r.headers, ...j }; };
before(async () => {
  if (skip) return;
  srv = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), env: process.env, stdio: ["ignore", "pipe", "inherit"] }); srv.stdout.on("data", (d) => { log += d; });
  for (let i = 0; i < 100 && !log.includes("Google keys"); i++) await new Promise((r) => setTimeout(r, 100));
  cookie = (await call("POST", "/api/auth/login", { username: "boss", password: "boss-password-1" })).head.get("set-cookie").split(";")[0];
});
after(async () => { if (skip) return; srv.kill(); await (await db.connect()).dropDatabase(); await db.close(); });

test("WhatsApp is off everywhere, the saved number stays", { skip }, async () => {
  await db.setMeta("settings", { waNumber: "919876500000", waAutoReplyOn: true });
  assert.equal((await call("GET", "/api/auth/me")).whatsapp, false); assert.doesNotMatch(log, /WhatsApp/); assert.match(log, /Mail Sender is running/);
  assert.equal((await call("GET", "/api/whatsapp/list")).status, 404); assert.equal((await call("POST", "/api/whatsapp/campaign", { name: "a" })).status, 404);
  const l = (await call("POST", "/api/leads", { name: "Neha Rao", email: "n@r.in", phone: "9811100011" })).lead;
  for (const u of ["send", "log"]) assert.equal((await call("POST", `/api/leads/${l.id}/${u}`, { channel: "whatsapp", dir: "out", body: "x" })).status, 400);
  assert.equal((await call("POST", `/api/leads/${l.id}/log`, { channel: "phone", dir: "out", body: "x" })).status, 200);
  assert.ok((await call("GET", "/api/templates")).templates.every((t) => t.channel === "email"));
  const s = await call("GET", "/api/admin/settings"); assert.equal(s.settings.waNumber, ""); await call("PUT", "/api/admin/settings", { waNumber: "", waAutoReplyOn: false, closeDays: 9 });
  const m = await db.getMeta("settings"); assert.deepEqual([m.waNumber, m.waAutoReplyOn, m.closeDays], ["919876500000", true, 9]);
  const p = await call("POST", "/api/mail/preview", { subject: "Hi", body: "Hello\n{whatsapp}\nBye" }); assert.equal(p.body, "Hello\nBye");
});
test("{whatsapp} in an old template leaves no trace", () => assert.equal(fill("Hi {first_name} {whatsapp}", { name: "Neha Rao" }, { senderName: "", waNumber: "919876500000" }), "Hi Neha "));
test("Latin text is readable in the raw mail, Hindi and long lines arrive unchanged", () => {
  const read = (raw) => Buffer.from(raw.split("\r\n\r\n").slice(1).join("\r\n\r\n").replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (m, x) => String.fromCharCode(parseInt(x, 16))), "latin1").toString("utf8").replace(/\r\n/g, "\n");
  const mail = (text) => gmail.mime({ from: "a@b.in", name: "Ankit", to: "x@y.in", subject: "Hi", text });
  const text = `Hello Neha,\n\nprice = 5 € and ${"a long line ".repeat(20)}\nends with a space \n.\nAnkit`, raw = mail(text);
  assert.match(raw, /quoted-printable/); assert.match(raw, /^Hello Neha,\r$/m); assert.equal(read(raw).trimEnd(), text); assert.ok(raw.split("\r\n").every((l) => l.length <= 76));
  const hindi = mail("नमस्ते, आप कैसे हैं?"); assert.match(hindi, /base64/); assert.equal(Buffer.from(hindi.split("\r\n\r\n")[1], "base64").toString(), "नमस्ते, आप कैसे हैं?");
});
test("domain check: only a clear no stops an e-mail", async () => {
  const err = (code) => async () => { throw Object.assign(new Error(code), { code }); }, has = (x) => async () => [x];
  const look = async (mx, a = err("ENODATA"), aaaa = err("ENODATA")) => { domain.known.clear(); Object.assign(domain.ask, { mx, a, aaaa }); return domain.takesMail("x@y.in"); };
  assert.equal(await look(has({ exchange: "mx.y.in" })), true); assert.equal(await look(has({ exchange: "" })), false); assert.equal(await look(err("ENOTFOUND")), false);
  assert.equal(await look(err("ETIMEOUT")), true); assert.equal(await look(err("ESERVFAIL")), true); assert.equal(await look(err("ENODATA"), has("1.2.3.4")), true); assert.equal(await look(err("ENODATA")), false); assert.equal(await look(err("ENODATA"), err("ETIMEOUT")), true);
});
test("a sheet with e-mails only can be saved, the numbers say what was done", { skip }, async () => {
  const up = (text, save) => call("POST", "/api/leads/import", { text, save });
  const text = "Mail ID\nonly1@one.in\nonly2@gmail.con\nonly1@one.in", p = await up(text); assert.deepEqual([p.good, p.twice, p.typos, p.columns[0].as, p.columns[0].from], [2, 1, 1, "E-mail", "Mail ID"]);
  assert.equal((await up(text, true)).added, 2); const l = (await call("GET", "/api/leads?q=only2")).leads[0]; assert.equal(l.emails[0], "only2@gmail.com");
  assert.equal((await call("PATCH", `/api/leads/${l.id}`, { name: "", company: "", note: "x" })).status, 200);
});
