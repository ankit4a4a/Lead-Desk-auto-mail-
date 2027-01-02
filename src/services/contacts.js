/** Clean e-mail addresses / phone numbers and read rows pasted from a sheet. */
const email = (v) => { const s = String(v ?? "").trim().toLowerCase().replace(/^mailto:/, ""); return /^[^\s@,;<>"]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(s) && s.length <= 254 ? s : null; };
/** Digits with country code. Without one: an Indian number. */
function phone(v) {
  const raw = String(v ?? "").trim();
  let d = raw.replace(/\D/g, "");
  if (!d || /[a-z]{3}/i.test(raw)) return null;
  if (d.startsWith("00")) d = d.slice(2);
  else if (!raw.startsWith("+")) { if (d.length === 11 && d[0] === "0") d = `91${d.slice(1)}`; else if (d.length === 10) d = `91${d}`; }
  return d.length >= 10 && d.length <= 15 ? d : null;
}
const isMobile = (p) => Boolean(p) && (!p.startsWith("91") || p.length !== 12 || /^91[6-9]/.test(p)); // an Indian landline has no WhatsApp
const text = (v, max = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const split = (v) => String(v ?? "").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
const uniq = (l) => [...new Set(l.filter(Boolean))];
const emails = (...v) => uniq(v.flat().flatMap(split).map(email)).slice(0, 6);
const phones = (...v) => uniq(v.flat().flatMap(split).map(phone)).slice(0, 6);
const keysOf = (l) => [...l.emails.map((e) => `e:${e}`), ...l.phones.map((p) => `p:${p}`)];
const firstName = (name) => { const w = text(name).replace(/^(?:(?:dr|prof|mr|mrs|ms|shri|smt|adv|ca|er)\.?\s+)+/i, "").split(" ")[0]; return w && !/^[a-z]\.?$/i.test(w) ? w : text(name); };

// ---- pasted rows (tabs from a sheet, or a CSV) ----
/** Text -> cells. A quoted cell can hold the separator and line breaks. */
function matrix(input) {
  const s = String(input || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), line = s.split("\n", 12).join("\n");
  const sep = s.includes("\t") ? "\t" : line.split(";").length > line.split(",").length ? ";" : ",";
  const read = (quotes) => {
    const out = []; let row = [], cur = "", q = false, start = true;
    const cell = () => { row.push(cur.trim()); cur = ""; start = true; };
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"' && s[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; continue; }
      if (quotes && start && c === '"') { q = true; start = false; } else if (c === sep) cell(); else if (c === "\n") { cell(); out.push(row); row = []; } else { cur += c; if (c !== " ") start = false; }
    }
    if (q) return null; // a single " that is never closed: plain text
    cell(); out.push(row);
    return out;
  };
  return read(true) || read(false);
}
/** Cells -> leads: see align.js */
const rowsOf = (list) => require("./align").rowsOf(list);
const parseRows = (input) => rowsOf(matrix(input));
module.exports = { email, phone, emails, phones, isMobile, text, keysOf, firstName, matrix, rowsOf, parseRows };
