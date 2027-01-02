/** Lists in any shape: the tool sorts them by itself. */
const { test } = require("node:test");
const assert = require("node:assert");
const { rowsOf, sheets } = require("../src/services/align");
const see = (rows) => rowsOf(rows).map((l) => [l.name, l.company, l.emails.join(" "), l.phones.join(" ")]);
const AMIT = ["Amit Jain", "Jain Tex", "a@jain.in", "919811122222"], RAO = ["Neha Rao", "Rao Foods", "n@rao.in", "919820011111"];

test("any order, any heading, no heading", () => {
  assert.deepEqual(see([["Leads 2026"], [], ["S.No", "E-Mail ID", "Mob.", "Firm", "Contact Person", "Address"], ["1", "a@jain.in", "98111 22222", "Jain Tex", "AMIT JAIN", "12, MG Road, Surat 395003"], ["2", "n@rao.in", "+91-98200-11111", "Rao Foods", "neha rao", "-"]]), [AMIT, RAO]);
  assert.deepEqual(see([["a@jain.in", "9811122222", "Jain Tex", "Amit Jain"], ["n@rao.in", "9820011111", "Rao Foods", "Neha Rao"]]), [AMIT, RAO]);
  assert.deepEqual(see([["Last Name", "First Name", "Organisation", "Email", "Phone"], ["Jain", "Amit", "Jain Tex", "a@jain.in", "9811122222"]]), [AMIT]);
  assert.deepEqual(see([["नाम", "कंपनी", "ईमेल", "मोबाइल"], ["Amit Jain", "Jain Tex", "a@jain.in", "9811122222"]]), [AMIT]);
  assert.deepEqual(see([["Name", "Email"], ["Sharma Enterprises", "s@s.in"], ["Gupta Traders", "g@g.in"]]), [["", "Sharma Enterprises", "s@s.in", ""], ["", "Gupta Traders", "g@g.in", ""]]);
});
test("cells in the wrong column, wrong headings, one below the other, one person per column", () => {
  assert.deepEqual(see([["Name", "Email", "Phone", "Company"], ["Amit Jain", "a@jain.in", "9811122222", "Jain Tex"], ["Neha Rao", "9820011111", "n@rao.in", "Rao Foods"]]), [AMIT, RAO]);
  assert.deepEqual(see([["Phone", "Email", "Name", "Company"], ["a@jain.in", "9811122222", "Amit Jain", "Jain Tex"], ["n@rao.in", "9820011111", "Neha Rao", "Rao Foods"]]), [AMIT, RAO]);
  assert.deepEqual(see([["Name", "Amit Jain"], ["Company", "Jain Tex"], ["Email", "a@jain.in"], ["Phone", "9811122222"], ["Name", "Neha Rao"], ["Company", "Rao Foods"], ["Email", "n@rao.in"], ["Phone", "9820011111"]]), [AMIT, RAO]);
  assert.deepEqual(see([["Name", "Amit Jain", "Neha Rao"], ["Company", "Jain Tex", "Rao Foods"], ["Email", "a@jain.in", "n@rao.in"], ["Mobile", "9811122222", "9820011111"]]), [AMIT, RAO]);
});
test("several e-mails: in one cell, in several columns, in several rows of the same person", () => {
  assert.equal(see([["Name", "Email"], ["Amit", "a@j.in / b@j.in c@j.in\nd@j.in"]])[0][2], "a@j.in b@j.in c@j.in d@j.in");
  assert.equal(see([["Name", "Email 1", "Email 2"], ["Amit", "a@j.in", "b@j.in"]])[0][2], "a@j.in b@j.in");
  const r = rowsOf([["Name", "Company", "Email"], ["Amit Jain", "Jain Tex", "a@j.in"], ["Neha Rao", "Rao", "n@r.in"], ["AMIT JAIN", "JAIN TEX", "b@j.in"]]); assert.deepEqual([r.length, r[0].emails, r.info.joined], [2, ["a@j.in", "b@j.in"], 1]);
  assert.deepEqual(rowsOf([["Email"], ["a@gmail.con"], ["b @ jain.in"], ["c(at)d.in"]]).map((l) => l.emails[0]), ["a@gmail.com", "b@jain.in", "c@d.in"]);
});
test("different people are never joined", () => {
  assert.equal(rowsOf([["Name", "City", "Email"], ["Rahul Sharma", "Delhi", "r1@gmail.com"], ["Rahul Sharma", "Pune", "r2@gmail.com"]]).length, 2);
  assert.equal(rowsOf([["Name", "Company", "Email"], ["Amit", "Jain Tex", "info@j.in"], ["Rita", "Jain Tex", "info@j.in"]]).length, 2);
  assert.deepEqual(rowsOf([["S.No", "Name", "Email"], ["1", "Amit", "a@j.in"], ["2", "", "x@gmail.com"]]).map((l) => l.emails.length), [1, 1]); // the name is missing, it is not Amit
  assert.equal(rowsOf([["a@j.in"], ["b@k.in"], ["c@l.in"]]).length, 3);
});
test("sheets with notes are left out; GST, pin code and links are no numbers or names", () => {
  assert.equal(sheets([[["Name", "Email"], ["Amit", "a@j.in"]], [["Remember"], ["call on monday"]]]).length, 1);
  assert.deepEqual(see([["Full Name", "Job Title", "Company", "Company Website", "Email", "Mobile", "GST No", "Pin Code"], ["Amit Jain", "CEO", "Jain Tex", "jaintex.in", "a@jain.in", "9811122222", "27AAPFU0939F1ZV", "395003"]]), [AMIT]);
});
