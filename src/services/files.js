/** Reads an uploaded list without an extra package: .xlsx and .docx (both are zip files with XML inside), .csv, .tsv, .txt. */
const zlib = require("zlib");
const { matrix, rowsOf } = require("./contacts");
const { sheets } = require("./align");
const fail = (m) => Object.assign(new Error(m), { bad: true });
const MAX = 80 * 1024 * 1024; // unpacked size of one part: a tiny file must not fill the memory

function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw fail("The file is damaged. Download it again.");
  const parts = new Map(); let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0 && at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50; n--) {
    const nameLen = buf.readUInt16LE(at + 28), name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    parts.set(name.replace(/^\//, ""), { method: buf.readUInt16LE(at + 10), size: buf.readUInt32LE(at + 20), at: buf.readUInt32LE(at + 42) });
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return (name) => {
    const p = parts.get(name); if (!p) return "";
    const from = p.at + 30 + buf.readUInt16LE(p.at + 26) + buf.readUInt16LE(p.at + 28), raw = buf.subarray(from, from + p.size);
    return (p.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX })).toString("utf8");
  };
}
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => { if (n) return NAMED[n] ?? m; const c = h ? parseInt(h, 16) : Number(d); return c <= 0x10ffff ? String.fromCodePoint(c) : ""; }).replace(/_x000D_/g, "");
const attr = (tag, k) => { const m = new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(tag); return m ? plain(m[1]) : ""; };
/** Text of all <t> parts; phonetic hints (<rPh>) are no text. */
const textOf = (xml, tag) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => plain(m[1])).join("");
const colNo = (ref) => [...ref.replace(/\d+/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function xlsx(read) {
  const noPrefix = (x) => x.replace(/<(\/?)(?:x|ss):/g, "<$1"); // some programs write <x:row>
  const shared = [...noPrefix(read("xl/sharedStrings.xml")).matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => textOf(m[1] || "", "t"));
  const rels = new Map([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b([^>]*)>/g)].map((m) => [attr(m[1], "Id"), attr(m[1], "Target")]));
  const sheets = [];
  for (const [, tag] of noPrefix(read("xl/workbook.xml")).matchAll(/<sheet\b([^>]*)>/g)) {
    const t = rels.get(attr(tag, "r:id")) || "", xml = noPrefix(read(t.startsWith("/") ? t.slice(1) : `xl/${t}`)), rows = [];
    for (const [, body] of xml.matchAll(/<row\b[^>]*?(?<!\/)>([\s\S]*?)<\/row>/g)) {
      const r = [];
      for (const [, a, inner = ""] of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const type = attr(a, "t"), ref = attr(a, "r"), i = ref ? colNo(ref) : r.length, v = textOf(inner, "v");
        if (i < 0 || i > 200) continue;
        // a number typed as a number: all digits, not 9.8E+9
        r[i] = (type === "s" ? shared[Number(v)] || "" : type === "inlineStr" ? textOf(inner, "t") : type ? v : v && Number.isFinite(Number(v)) && Math.abs(Number(v)) < 1e15 ? String(Number(v)) : v).trim();
      }
      rows.push(Array.from(r, (x) => x || ""));
    }
    sheets.push(rows);
  }
  return sheets;
}
const BOLD = /<w:b(?:\s+w:val="(?:1|true|on)")?\s*\/>/;
function docx(read) {
  const xml = read("word/document.xml"), tables = [];
  for (const [, tbl] of xml.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)) {
    tables.push([...tbl.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map(([, tr]) => [...tr.matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map(([, tc], i) => {
      const p = [...tc.matchAll(/<w:p\b[^>]*?(?<!\/)>([\s\S]*?)<\/w:p>/g)].map((m) => ({ t: textOf(m[1], "w:t").trim(), b: BOLD.test(m[1]) })).filter((x) => x.t);
      return (i === 1 && p.some((x) => x.b) ? p.filter((x) => x.b) : p).map((x) => x.t).join("\n"); // owner: the names are bold, the role below is not
    })));
  }
  return tables;
}
function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString("utf16le").slice(1);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (e) { return buf.toString("latin1"); }
}
/** -> rows like parseRows() */
function readFile(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw fail("The file is empty.");
  if (buf.readUInt32BE(0) === 0xd0cf11e0) throw fail("This is an old Excel file (.xls) or it has a password. Save it as .xlsx and upload it again.");
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    let lists;
    try {
      const read = unzip(buf);
      lists = read("xl/workbook.xml") ? xlsx(read) : read("word/document.xml") ? docx(read) : null;
    } catch (e) { throw e.bad ? e : fail("The file could not be read. Open it, save it again as .xlsx or .csv, then upload it."); }
    if (!lists) throw fail("This file has no list in it. Upload the Excel file (.xlsx), Word file (.docx) or a .csv.");
    const own = lists.find((l) => l[0] && l[0].includes("Lead Type")); // the scraper's sheet "Details" has every contact, "Data" is the same list
    return sheets(own ? [own] : lists);
  }
  if (buf.subarray(0, 1000).includes(0) && !(buf[0] === 0xff && buf[1] === 0xfe)) throw fail("This kind of file cannot be read. Upload .xlsx, .docx or .csv.");
  return rowsOf(matrix(decode(buf)));
}
module.exports = { readFile };
