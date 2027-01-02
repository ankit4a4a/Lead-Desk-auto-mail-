/** A stand-in for Google and Meta: only for the tests. */
const http = require("http");
function fake() {
  const f = { box: [], sent: [], wa: [], n: 0, sendError: null, tokenError: null, me: "me@test.in", meta: 0 };
  const b64 = (t) => Buffer.from(t).toString("base64url");
  f.put = ({ from, subject = "Re: hi", text = "", headers = {}, threadId, labels = ["INBOX"], owner = "me@test.in", to = owner }) => {
    const id = `m${++f.n}`;
    f.box.push({ id, owner, threadId: threadId || `t${f.n}`, labelIds: labels, internalDate: String(Date.now()), payload: { mimeType: "text/plain", headers: Object.entries({ From: from, To: to, Subject: subject, "Message-ID": `<${id}@x>`, ...headers }).map(([name, value]) => ({ name, value })), body: { data: b64(text) } } });
    return id;
  };
  f.server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (d) => (raw += d)).on("end", () => {
      const u = new URL(req.url, "http://x"), out = (o, c = 200) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (u.pathname === "/token") { const p = new URLSearchParams(raw), who = p.get("refresh_token") ? p.get("refresh_token").slice(2) : f.me; return f.tokenError ? out({ error: f.tokenError }, 400) : out({ access_token: `a:${who}`, refresh_token: `r:${who}`, expires_in: 3600 }); }
      const who = String(req.headers.authorization || "").replace(/^Bearer a:/, "");
      if (u.pathname.startsWith("/wa/")) { f.wa.push(JSON.parse(raw)); return out({ messages: [{ id: `wamid.${f.wa.length}` }] }); }
      if (f.tokenError && u.pathname.startsWith("/g/")) return out({ error: { message: "Invalid Credentials" } }, 401);
      if (u.pathname === "/g/profile") return out({ emailAddress: who });
      if (u.pathname === "/g/messages/send") {
        if (f.sendError) return out({ error: { message: f.sendError.m, errors: [{ reason: f.sendError.r || "x" }] } }, f.sendError.c);
        const b = JSON.parse(raw), mime = Buffer.from(b.raw, "base64url").toString();
        const id = f.put({ from: who, owner: who, threadId: b.threadId, labels: ["SENT"], text: "own", to: /^To: <(.+)>/m.exec(mime)[1] });
        const m = f.box.find((x) => x.id === id); f.sent.push({ mime, ...m, by: who, given: b.threadId });
        return out({ id, threadId: m.threadId });
      }
      if (u.pathname === "/g/messages") return out({ messages: f.box.filter((x) => x.owner === who).reverse().map(({ id, threadId }) => ({ id, threadId })) });
      const m = f.box.find((x) => u.pathname === `/g/messages/${x.id}`);
      if (m && u.searchParams.get("format") === "metadata") f.meta = (f.meta || 0) + 1;
      return m ? out(m) : out({ error: { message: "no" } }, 404);
    });
  });
  return f;
}
module.exports = fake;
