/** Puts an uploaded list in order by itself: finds out which column is what (from the heading AND from what stands in it),
 *  takes every e-mail and number out of a cell, cleans the names and joins the rows of one person. */
const c = require("./contacts");

// ---------------- headings ----------------
const KINDS = [
  ["type", /^lead type$/],
  ["skip", /^(?:id|date|month.*|published.*|designation|role|source.*|#|links?|missing|title|job title|post|position|department|dept|sex|gender|age|dob|url|site|web)$|status|source|linkedin|facebook|instagram|twitter|website|provider|verification|reason|\bvia\b|%|\bs\.? ?no\b|\bsr\.? ?(?:no|number)?\b|^sl\b|serial|\b(?:gst|pan|cin|tin|aadhaar|fax|pin|zip|postal|order|invoice|account|registration|lead id|customer id|client id)\b ?(?:no|number|code)?$|pincode|product|turnover|revenue|employees|industry|sector|category|^state$|^country$|amount|price|क्रमांक|क्रम|दिनांक|पद$/],
  ["pemail", /^(?:personal|owner)\b.*mail/], ["pphone", /^(?:personal|owner)\b.*(?:number|phone|mobile|num)/],
  ["email", /mail|ईमेल|ई-मेल|मेल/], ["phone", /phone|mobile|\bmob\b|\btel\b|telephone|\bcell\b|\bph\b|contact ?(?:num|no|detail)|number|whats ?app|फोन|फ़ोन|मोबाइल|नंबर|नम्बर/],
  ["company", /company|business|organi[sz]ation|\borg\b|\bfirm\b|\bshop\b|\bstore\b|brand|agency|institute|school name|hospital name|कंपनी|कम्पनी|फर्म|दुकान|संस्था/],
  ["city", /\bcity\b|location|\btown\b|district|शहर|जिला/],
  ["skip", /address|पता/],
  ["first", /^(?:first|given|f) ?name$/], ["middle", /^middle ?name$/], ["last", /^(?:last|family|l) ?name$|surname/],
  ["name", /name|owner|person|founder|\bceo\b|director|propriet|client|customer|^contact$|^lead$|नाम|मालिक/],
  ["note", /note|remark|comment|टिप्पणी/],
];
const headKind = (v) => { const s = String(v || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[*:_]+/g, " ").replace(/e mail/g, "email").replace(/\s+/g, " ").trim(); if (!s || s.length > 45 || s.includes("@")) return null; return (KINDS.find(([, re]) => re.test(s)) || [])[0] || null; };
/** "Mob." and "Firm" are headings, "Owner of Jain Tex in Surat" is not. */
const headish = (v) => String(v).trim().split(/\s+/).length <= 5 && !c.phone(v);

// ---------------- what a cell holds ----------------
const JUNK = /^(?:n\/?a|nil|null|none|not (?:found|available|given|provided)|unknown|undefined|no (?:e-?mail|phone|number)|[-–—_.?*]+)$/i;
const TYPO = { "gmail.con": "gmail.com", "gmail.cm": "gmail.com", "gmail.comm": "gmail.com", "gmial.com": "gmail.com", "gamil.com": "gmail.com", "gmai.com": "gmail.com", "gnail.com": "gmail.com", "gmail.co.in": "gmail.com", "yahoo.con": "yahoo.com", "yaho.com": "yahoo.com", "hotmail.con": "hotmail.com", "outlook.con": "outlook.com" };
const MAIL = /[a-z0-9_%+'&-][a-z0-9._%+'&-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
/** All e-mail addresses of a cell, whatever stands between them. rest: the text without them. */
function mailsIn(v, info) {
  let s = String(v).replace(/mailto:/gi, " ").replace(/\s*[[({]\s*at\s*[\])}]\s*/gi, "@").replace(/\s*[[({]\s*dot\s*[\])}]\s*/gi, ".");
  if (!s.includes("@")) return { found: [], rest: String(v) };
  s = s.replace(/\s*@\s*/g, "@").replace(/(@[a-z0-9-]+)\s*\.\s*(?=(?:com|in|co|org|net)\b)/gi, "$1.");
  const found = [];
  const rest = s.replace(MAIL, (m) => {
    let [a, d] = m.toLowerCase().split("@"); a = a.replace(/\.+$/, "");
    if (TYPO[d]) { if (info) info.typos++; d = TYPO[d]; }
    const ok = c.email(`${a}@${d}`); if (ok) found.push(ok);
    return " ";
  });
  return { found, rest };
}
const RUN = /(?:\+\d{1,3}[\s.-]?|\b91[\s-]?|\b0)?\(?[6-9]\d{4}\)?[\s-]?\d{5}\b|\+?\(?\d[\d\s().-]{8,16}\d/g;
function phonesIn(v) {
  const found = [], s = String(v).replace(/^'/, "").replace(/^(\d{10,15})\.0+$/, "$1"), add = (p) => { if (p) found.push(p); };
  for (const p of s.split(/[,;/|\n&]+|\band\b|\bor\b/i)) { const one = c.phone(p); if (one && p.replace(/\D/g, "").length <= 14) add(one); else for (const m of p.match(RUN) || []) add(c.phone(m.trim())); }
  return found;
}
const isPhone = (v) => /^[\s+()\d./,;|&-]{10,}$/.test(v) && !isDate(v) && phonesIn(v).length > 0;
const isDate = (v) => /^\d{1,2}[ ./-](?:[a-z]{3,9}|\d{1,2})[ ./-]\d{2,4}$|^\d{4}-\d{2}-\d{2}(?:[ T].*)?$|^[a-z]{3,9} \d{1,2}, \d{4}$/i.test(v);
const FIRM = /\b(?:pvt|private|ltd|limited|llp|inc|corp|corporation|gmbh|plc|llc|co\.|company|traders?|trading|enterprises?|industries|industry|solutions?|technologies|technology|tech|infotech|software|systems?|services?|agency|agencies|associates?|consultants?|consultancy|consulting|exports?|imports?|textiles?|fabrics?|foods?|builders?|developers?|construction|constructions|infra|infrastructure|interiors?|studio|media|marketing|logistics|transport|travels?|tours|hotels?|restaurant|cafe|hospital|clinic|diagnostics?|pharma|pharmacy|school|college|academy|institute|university|foundation|trust|ngo|group|holdings|ventures|stores?|mart|motors|jewellers|jewels|electronics|electricals|engineering|works|labs?|digital|creations?|designs?|sons|brothers|bros|realty|properties|estates?|finance|capital|bank|magazine|news)\b\.?/i;
const ROLE = /\b(?:ceo|cto|cfo|coo|cmo|md|managing director|director|founder|co-?founder|owner|partner|proprietor|manager|head|president|vice president|vp|chairman|chairperson|executive|officer|engineer|developer|designer|consultant|hr|sales|marketing head|principal|editor)\b/i;
const CITIES = new Set("agra ahmedabad ajmer aligarh allahabad ambala amritsar aurangabad bangalore bareilly bengaluru bhopal bhubaneswar bikaner bokaro calicut chandigarh chennai coimbatore cuttack dehradun delhi dhanbad dubai durgapur erode faridabad firozabad gandhinagar ghaziabad goa gorakhpur greater noida guntur gurgaon gurugram guwahati gwalior haridwar hisar hosur howrah hubli hyderabad indore jabalpur jaipur jalandhar jammu jamnagar jamshedpur jhansi jodhpur kanpur karnal kochi cochin kolhapur kolkata kota kozhikode london lucknow ludhiana madurai mangalore mangaluru mathura meerut mohali moradabad morbi mumbai mysore mysuru nagpur nashik navi mumbai new delhi new york noida panaji panipat patiala patna pondicherry prayagraj puducherry pune raipur rajkot ranchi rishikesh rohtak roorkee rourkela salem saharanpur secunderabad shimla siliguri singapore sonipat srinagar surat thane tiruppur trichy trivandrum thiruvananthapuram udaipur ujjain vadodara baroda varanasi vijayawada visakhapatnam vizag warangal".split(" ").concat(["greater noida", "navi mumbai", "new delhi", "new york"]));
const isCity = (v) => CITIES.has(String(v).toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim());
const isText = (v) => /\p{L}{2}/u.test(v) && !/^(?:https?:|www\.)|^[\w-]+\.(?:com|in|org|net|co\.in)\/?$/i.test(v) && !isDate(v);

// ---------------- clean text ----------------
const SMALL = { pvt: "Pvt", ltd: "Ltd", "pvt.": "Pvt.", "ltd.": "Ltd.", and: "and", of: "of", the: "the", inc: "Inc", mr: "Mr", mrs: "Mrs", ms: "Ms", dr: "Dr", "mr.": "Mr.", "mrs.": "Mrs.", "ms.": "Ms.", "dr.": "Dr.", shri: "Shri", smt: "Smt" };
/** "AMIT JAIN" and "amit jain" -> "Amit Jain". Mixed writing is left as it is. Company: HDFC, IBM stay. */
function nice(v, firm) {
  const s = c.text(v).replace(/^[\s,;:|.-]+|[\s,;:|-]+$/g, "");
  const core = s.replace(/^(?:(?:dr|prof|mr|mrs|ms|shri|smt|adv|er)\b\.?\s*)+/i, "");
  if (!/[a-z]/i.test(s) || (/[a-z]/.test(core) && /[A-Z]/.test(core)) || (firm && !/\s/.test(s) && s === s.toUpperCase())) return s;
  const up = core === core.toUpperCase();
  return s.toLowerCase().split(" ").map((w, i) => SMALL[w] && (i || !/^(?:and|of|the)$/.test(w)) ? SMALL[w] : up && (/^[a-z]\.?$/.test(w) || (firm && (w.length <= 3 || !/[aeiouy]/.test(w)))) ? w.toUpperCase() : w.replace(/(^|[-.'(&])([a-z])/g, (m, a, b) => a + b.toUpperCase())).join(" ");
}
const person = (v) => nice(String(v).replace(/^\s*\d{1,4}[.)]\s+/, "").replace(/\s*\n\s*/g, ", ").replace(new RegExp(`\\s*(?:\\(\\s*${ROLE.source}[^)]*\\)|(?:[,|/–]|\\s-)\\s*${ROLE.source}[^,]*)\\s*$`, "i"), ""));

// ---------------- the columns ----------------
const LABEL = { email: "E-mail", pemail: "E-mail", phone: "Phone", pphone: "Phone", name: "Name", first: "First name", middle: "Middle name", last: "Last name", company: "Company", city: "City", note: "Note" };
const SCRAPER = ["skip", "name", "company", "city", "email", "phone", "pemail", "pphone"]; // "Copy all" of the scraper
const share = (cells, fn) => (cells.length ? cells.filter(fn).length / cells.length : 0);
function kindsOf(rows, head) {
  const wide = Math.max(...rows.map((r) => r.length), head ? head.length : 0), part = rows.slice(0, 400);
  const col = Array.from({ length: wide }, (_, i) => part.map((r) => r[i]).filter((v) => v && !JUNK.test(v)));
  const kinds = col.map((cells, i) => {
    const told = head ? headKind(head[i]) : null;
    if (told === "type" || (told === "skip" && head)) return told;
    if (!cells.length) return told || "skip";
    if (share(cells, (v) => mailsIn(v).found.length) >= 0.5) return told === "pemail" ? told : "email";
    if (share(cells, isPhone) >= 0.5) return told === "pphone" ? told : "phone";
    if (told === "email" || told === "pemail") return share(cells, (v) => mailsIn(v).found.length) > 0 || !share(cells, (v) => isPhone(v) || isText(v)) ? told : null;
    if (told === "phone" || told === "pphone") return share(cells, (v) => phonesIn(v).length) > 0 ? told : null;
    if (told) return told;
    return share(cells, isText) < 0.5 ? "skip" : null;
  });
  const has = (k) => kinds.includes(k), named = () => has("name") || has("first") || has("last");
  const open = () => kinds.map((k, i) => (k ? -1 : i)).filter((i) => i >= 0);
  const firm = (i) => share(col[i], (v) => FIRM.test(v));
  // a column called "Name" that is full of companies
  kinds.forEach((k, i) => { if (k === "name" && !has("company") && firm(i) >= 0.5) kinds[i] = "company"; });
  for (const i of open()) if (share(col[i], isCity) >= 0.4) kinds[i] = has("city") ? "skip" : "city";
  for (const i of open()) if (share(col[i], (v) => ROLE.test(v) && v.split(/\s+/).length <= 4) >= 0.5 || share(col[i], (v) => v.length > 45 || (/\d/.test(v) && /,/.test(v))) >= 0.5) kinds[i] = head ? "skip" : "note";
  if (!has("company")) { const best = open().sort((a, b) => firm(b) - firm(a))[0]; if (best !== undefined && firm(best) >= 0.25) kinds[best] = "company"; }
  for (const k of ["name", "company", ...(head ? [] : ["city"])]) { const i = open()[0]; if (i !== undefined && !(k === "name" ? named() : has(k))) kinds[i] = k; }
  for (const i of open()) kinds[i] = head ? "skip" : "note";
  return kinds;
}
/** The heading can stand below a title. */
function findHead(rows) {
  let best = -1, most = 0;
  for (let n = 0; n < Math.min(10, rows.length); n++) {
    const r = rows[n], cells = r.filter(Boolean);
    if (!cells.length || cells.some((v) => mailsIn(v).found.length || isPhone(v) || isDate(v)) || share(cells, headish) < 0.7) continue;
    const kinds = r.map(headKind), useful = kinds.filter((k) => k && k !== "skip"), known = kinds.filter(Boolean).length;
    if (useful.length >= 2 && known >= cells.length / 2) { if (useful.length > most) { best = n; most = useful.length; } continue; }
    if (!most && useful.length === 1 && ((cells.length === 1 && useful.some((k) => /mail|phone/.test(k))) || known >= 2)) { // a single "Email" above the addresses
      const i = kinds.findIndex((k) => k && k !== "skip"), below = rows.slice(n + 1, n + 60).map((x) => x[i]).filter(Boolean);
      if (/mail/.test(kinds[i]) ? share(below, (v) => mailsIn(v).found.length) >= 0.5 : /phone/.test(kinds[i]) ? share(below, isPhone) >= 0.5 : rows.slice(n + 1, n + 60).some((x) => x.some((v) => v && mailsIn(v).found.length))) { best = n; most = 1; }
    }
  }
  return best;
}
/** "Name | Amit", "E-mail | a@b.in" one below the other -> a normal table. */
function fromBlocks(rows) {
  const lines = rows.map((r) => { const v = r.filter(Boolean); if (v.length !== 1) return r; const m = /^([^:@]{2,30}):\s*(\S[\s\S]*)$/.exec(v[0]); return m && headKind(m[1]) ? [m[1], m[2]] : r; });
  const kind = (r) => (r[0] && headish(r[0]) && r[1] ? headKind(r[0]) : null), kinds = lines.map(kind), known = kinds.filter((k) => k && k !== "skip");
  if (new Set(known).size < 2 || kinds.filter(Boolean).length < lines.length * 0.6 || lines.length < 2) return null;
  if (!lines.some((r, i) => /mail|phone/.test(kinds[i] || "") && r.slice(1).some((v) => v && (mailsIn(v).found.length || isPhone(v))))) return null;
  const wide = Math.max(...lines.map((r) => r.filter(Boolean).length)), people = [], start = known[0];
  for (let n = 1; n < wide; n++) { // one person below the other, or one person per column
    let p = null;
    lines.forEach((r, i) => { const k = kinds[i]; if (!k || !r[n]) return; if (!p || (k === start && p[k])) people.push(p = {}); (p[k] = p[k] || []).push(r[n]); });
  }
  const all = [...new Set(known)], names = { ...LABEL };
  return [all.map((k) => names[k] || k), ...people.map((p) => all.map((k) => (p[k] || []).join("\n")))];
}

// ---------------- rows -> leads ----------------
const FREE = /^(?:gmail|yahoo|ymail|hotmail|outlook|live|icloud|rediffmail|rediff|aol|proton(?:mail)?)\./;
const domains = (l) => l.emails.map((e) => e.split("@")[1]).filter((d) => !FREE.test(d));
function rowsOf(list) {
  const info = { columns: [], joined: 0, typos: 0 };
  let rows = list.map((r) => r.map((v) => String(v ?? "").trim())).filter((r) => r.some(Boolean));
  const done = (out) => Object.assign(out, { info });
  if (!rows.length) return done([]);
  let at = findHead(rows);
  if (at < 0) { const t = fromBlocks(rows); if (t) { rows = t; at = 0; } }
  const head = at < 0 ? null : rows[at];
  if (head) { const same = head.join("\t").toLowerCase(); rows = rows.slice(at + 1).filter((r) => r.join("\t").toLowerCase() !== same); } // the heading again on every page
  if (!rows.length) return done([]);
  const copied = !head && share(rows, (r) => r.length === 8 && (!r[0] || isDate(r[0]))) > 0.5; // "Copy all" of the scraper
  const kinds = copied ? SCRAPER : kindsOf(rows, head), scraper = copied || Boolean(head && head.some((h) => /^lead type$/i.test(h)));
  const hasWho = kinds.some((k) => /^(?:name|first|last|company)$/.test(k));
  info.columns = kinds.map((k, i) => (LABEL[k] ? { as: LABEL[k], from: head && head[i] ? c.text(head[i], 40) : `column ${i + 1}` } : null)).filter(Boolean);
  const out = [];
  for (const r of rows) {
    const x = { name: [], first: [], middle: [], last: [], company: [], city: [], note: [], e: [], p: [], loose: [] };
    let others = 0;
    kinds.forEach((k, i) => {
      let v = (r[i] || "").replace(/ \(owner\)/gi, ""); // mark in the scraper's Word file
      if (!v || JUNK.test(v)) return;
      if (k === "type") { x.other = /^other$/i.test(v); return; }
      if (k === "skip") { others++; return; }
      const m = mailsIn(v, info); x.e.push(...m.found);
      if (m.found.length) { // what is left of "Amit Jain <a@b.in>, 98111 22222"
        x.p.push(...phonesIn(m.rest));
        v = m.rest.replace(RUN, " ").replace(/\b(?:e-?mails?|mail id|phone|mob(?:ile)?|tel|ph|personal|office|work|name)\b\s*[:.-]*/gi, " ").replace(/[<>()"]+/g, " ").trim();
        if (!/\p{L}{2}/u.test(v)) return;
        if (/mail|phone/.test(k)) { x.loose.push(...v.split(/\s*[,;|/\n]\s*|\s+-\s+/).filter((t) => /\p{L}{2}/u.test(t))); return; }
      } else if (/phone/.test(k) || (k !== "note" && isPhone(v))) {
        const p = phonesIn(v); x.p.push(...p);
        if (!p.length && isText(v) && !/mail/.test(k)) x.loose.push(v);
        return;
      } else if (/mail/.test(k)) { if (isText(v) && !v.includes("@")) x.loose.push(v); return; }
      x[k].push(v.replace(/\s*\n\s*/g, ", "));
    });
    const l = { name: person([...new Set(x.name)][0] || [...x.first, ...x.middle, ...x.last].join(" ")), company: nice(x.company[0] || "", true), city: c.text(nice((x.city[0] || "").replace(/[\s,-]*\b\d{6}\b/, "")), 60), note: c.text(x.note.join(" "), 1000), emails: c.emails(x.e), phones: c.phones(x.p.map((p) => `+${p}`)) };
    // text that stood in the e-mail or phone column fills what is still empty, nothing else
    for (const t of x.loose) { if (t.split(/\s+/).length > 6) continue; if (isCity(t)) { l.city = l.city || nice(t); continue; } if (FIRM.test(t) ? !l.company : l.name && !l.company && !hasWho) l.company = nice(t, true); else if (!l.name && !FIRM.test(t) && !ROLE.test(t)) l.name = person(t); }
    if (!l.company && /\b(?:pvt|private|ltd|limited|llp|inc|industries|enterprises|traders)\b/i.test(l.name)) { l.company = nice(l.name, true); l.name = ""; }
    if (x.other) l.other = true;
    if (!l.name && !l.company && !l.city && !l.note) {
      if (!l.emails.length && !l.phones.length) { if (!others) continue; out.push(l); continue; }
      // 2nd, 3rd e-mail / number of the lead above. Not when it can be somebody else whose name is missing.
      const up = out[out.length - 1], more = up && hasWho && (up.name || up.company) && (scraper || (!others && (domains(l).some((d) => domains(up).includes(d)) || !(l.emails.length && l.phones.length))));
      if (more) { add(up, l); continue; }
    }
    out.push(l);
  }
  return done(join(out, info));
}
const add = (to, l) => { to.emails = c.emails(to.emails, l.emails); to.phones = c.phones([...to.phones, ...l.phones].map((p) => `+${p}`)); };
const norm = (v) => v.toLowerCase().replace(/\b(?:dr|prof|mr|mrs|ms|shri|smt|pvt|private|ltd|limited)\b\.?/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
/** One person (or one company without a name) in several rows becomes one lead with all e-mails and numbers. */
function join(list, info) {
  const by = new Map(), out = [];
  for (const l of list) {
    const n = norm(l.name), f = norm(l.company), ways = [...(f ? [`w:${n}|${f}`] : []), ...(n ? c.keysOf(l).map((k) => `${k}|${n}`) : [])];
    const have = ways.map((w) => by.get(w)).find((x) => x && (!x.city || !l.city || norm(x.city) === norm(l.city)) && (!f || !x.company || norm(x.company) === f) && new Set([...x.emails, ...l.emails]).size <= 6 && new Set([...x.phones, ...l.phones]).size <= 6);
    if (have) {
      add(have, l); for (const k of ["name", "company", "city", "note"]) have[k] = have[k] || l[k];
      if (!l.other) delete have.other;
      if (info) info.joined++;
      for (const w of ways) by.set(w, have);
    } else { out.push(l); for (const w of ways) if (!by.has(w)) by.set(w, l); }
  }
  return out;
}
/** Several sheets of one file: sheets without any contact (notes, totals) are left out. */
function sheets(lists) {
  let parts = lists.map(rowsOf).filter((p) => p.length);
  if (parts.some((p) => p.some((l) => l.emails.length || l.phones.length))) parts = parts.filter((p) => p.some((l) => l.emails.length || l.phones.length));
  const info = { columns: [], joined: 0, typos: 0 };
  for (const p of parts) { info.joined += p.info.joined; info.typos += p.info.typos; for (const x of p.info.columns) if (!info.columns.some((y) => y.as === x.as && y.from === x.from)) info.columns.push(x); }
  return Object.assign(parts.length > 1 ? join(parts.flat(), info) : parts.flat(), { info });
}
module.exports = { rowsOf, sheets, mailsIn, phonesIn, nice };
