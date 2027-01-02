const { test } = require("node:test");
const assert = require("node:assert");
const c = require("../src/services/contacts"), g = require("../src/services/gmail"), { fill, missing, render } = require("../src/services/fill"), { STOP_RE } = require("../src/services/leads");
test("numbers and addresses", () => {
  assert.equal(c.phone("098200 11111"), "919820011111"); assert.equal(c.phone("+44 7911 123456"), "447911123456"); assert.equal(c.phone("12345"), null); assert.equal(c.email("A@B.co.in"), "a@b.co.in"); assert.equal(c.email("a@b"), null);
  assert.ok(!c.isMobile("912226543210")); assert.equal(c.firstName("Dr. Neha Rao"), "Neha");
});
test("no header can be smuggled in; other scripts are encoded", () => {
  const m = g.mime({ from: "a@b.in", name: "अंकित", to: "x@y.in\r\nBcc: z@z.in", subject: "Hi\r\nBcc: q@q.in", text: "a", html: "b" });
  assert.ok(!/^Bcc:/m.test(m)); assert.match(m, /From: =\?UTF-8\?B\?/);
});
test("template", () => {
  const s = { senderName: "Ankit", waNumber: "", signature: "" }, l = { name: "Neha Rao", company: "", ref: "ABCDEF" };
  assert.equal(fill("{first_name} {company} {sender}", l, s), "Neha {company} Ankit"); assert.deepEqual(missing("Hi {company} {whatsapp}", s), ["{company}", "{whatsapp}"]);
  assert.match(render("<b>x</b>", l, s, null).html, /&lt;b&gt;x/); assert.match(render("x", l, s, null).text, /Reply "STOP"/);
});
test("stop words", () => { for (const t of ["STOP", "please unsubscribe", "not interested", "don't message me", "mat bhejo"]) assert.ok(STOP_RE.test(t), t); for (const t of ["Yes, call me", "I am interested"]) assert.ok(!STOP_RE.test(t), t); });

const { readFile } = require("../src/services/files"), fs = require("fs"), at = (n) => fs.readFileSync(`${__dirname}/files/${n}`);
test("files of the scraper: Excel and Word give the same leads", () => {
  for (const n of ["scraper.xlsx", "scraper.docx"]) {
    const r = readFile(at(n)), a = r.find((x) => x.company.startsWith("Jain")); assert.equal(r.length, 4, n);
    assert.deepEqual([a.name, a.company, a.city, a.emails, a.phones], ["Amit Jain, Rita Jain", "Jain & Sons <Tex>", "Surat", ["info@jaintex.in", "sales@jaintex.in", "amit@jaintex.in"], ["919811122222", "919811133333"]]);
    assert.deepEqual(r.find((x) => x.name === "Wei Tan").phones, ["6581234567"]);
  }
  assert.equal(readFile(at("scraper.xlsx")).filter((x) => x.other).length, 1);
});
test("other lists: title above the heading, numbers as numbers, several sheets, csv kinds, wrong files", () => {
  const r = readFile(at("other.xlsx")); assert.deepEqual(r.filter((x) => x.emails.length).map((x) => [x.name, x.company, x.phones[0]]), [["Uma Nair", "Nair & Co", "919845012345"], ["Old Lead", "X", "447911123456"], ["Dev Anand", "", undefined]]);
  const c1 = readFile(Buffer.from("My list 2026\nFull Name;E-mail Address;Company;Mobile No\n\"Rao; Neha\";n@r.in;\"R \"\"x\"\"\nLtd\";9811122222\n")); assert.deepEqual([c1[0].name, c1[0].company, c1[0].emails[0], c1[0].phones[0], c1.length], ["Rao; Neha", 'R "x", Ltd', "n@r.in", "919811122222", 1]);
  assert.equal(readFile(Buffer.from("\ufeffName\tEmail\nनेहा\tn@r.in", "utf16le"))[0].name, "नेहा"); assert.equal(readFile(Buffer.from("Name,Email\nJos\xe9,j@r.in", "latin1"))[0].name, "José");
  assert.equal(c.parseRows('5" pipe seller\tPipes\tPune\tp@p.in')[0].name, '5" Pipe Seller');
  for (const [b, m] of [[Buffer.alloc(0), /empty/], [Buffer.from("d0cf11e0a1b11ae1", "hex"), /old Excel/], [Buffer.from("PK\x03\x04 broken broken broken broken"), /damaged/], [Buffer.from([1, 0, 2, 0, 3]), /cannot be read/]]) assert.throws(() => readFile(b), m);
});
