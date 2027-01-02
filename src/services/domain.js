/** Does the part after the @ take mail at all? Only a clear "no" counts; when the name server does not answer, the e-mail goes out. */
const dns = require("dns").promises;
const config = require("../config");
const resolver = new dns.Resolver({ timeout: 3000, tries: 2 });
const ask = { mx: (d) => resolver.resolveMx(d), a: (d) => resolver.resolve4(d), aaaa: (d) => resolver.resolve6(d) }; // the tests put their own in
const known = new Map(); // domain -> { ok, until }
const NONE = ["ENOTFOUND", "ENODATA"];

async function look(d) {
  try { const mx = await ask.mx(d); if (mx.length) return mx.some((x) => x.exchange && x.exchange !== "."); } catch (e) { // "." = takes no mail
    if (e.code === "ENOTFOUND") return false; // no such domain
    if (e.code !== "ENODATA") return true;
  }
  for (const k of ["a", "aaaa"]) { try { if ((await ask[k](d)).length) return true; } catch (e) { if (!NONE.includes(e.code)) return true; } } // no MX: the domain itself takes the mail
  return false;
}
async function takesMail(email) {
  if (!config.mxCheck) return true;
  const d = String(email).split("@").pop().toLowerCase(), hit = known.get(d);
  if (hit && hit.until > Date.now()) return hit.ok;
  const ok = await look(d);
  if (known.size > 5000) known.clear();
  known.set(d, { ok, until: Date.now() + 3600000 });
  return ok;
}
module.exports = { takesMail, ask, known };
