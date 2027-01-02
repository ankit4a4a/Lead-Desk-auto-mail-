const { getMeta, setMeta } = require("../db");
const { wa } = require("../config");
// gapMinSec / gapMaxSec: seconds between two e-mails of one account (up to 3.1 it was gapMin / gapMax in minutes)
const DEFAULTS = {
  senderName: "", signature: "", footer: 'Not interested? Reply "STOP" and I will not write again.', paused: false,
  perAccount: 30, allowedPerDay: 200, gapMinSec: 20, gapMaxSec: 20, startHour: 9, endHour: 19,
  reminderOn: true, reminderDays: 4, reminderBody: "Hello {first_name},\n\nI wrote to you a few days ago. Is this interesting for you? A short yes or no is enough.\n\n{sender}",
  closeDays: 7, stopLink: false, waNumber: "", waAutoReplyOn: false, waAutoReply: "Thank you for your message. We will answer soon.",
};
// limits that protect the Gmail account and the people who are written to
const RANGE = { perAccount: [1, 30], allowedPerDay: [1, 400], gapMinSec: [10, 7200], gapMaxSec: [10, 7200], startHour: [0, 23], endHour: [1, 24], reminderDays: [2, 30], closeDays: [2, 60] };
const get = async () => { const { _id, ...s } = (await getMeta("settings")) || {}; return { ...DEFAULTS, ...s, ...(wa.on ? {} : HIDDEN) }; };
// WhatsApp is hidden: the saved number stays in the database, but nothing uses it
const HIDDEN = { waNumber: "", waAutoReplyOn: false }, WA_KEYS = ["waNumber", "waAutoReplyOn", "waAutoReply", "allowedPerDay"];
async function save(input) {
  const set = {};
  for (const [k, d] of Object.entries(DEFAULTS)) {
    if (input[k] === undefined || (!wa.on && WA_KEYS.includes(k))) continue;
    if (typeof d === "boolean") set[k] = Boolean(input[k]);
    else if (typeof d === "number") {
      const n = Math.round(Number(input[k])), [a, b] = RANGE[k];
      if (!Number.isFinite(n) || n < a || n > b) throw Object.assign(new Error(`${LABEL[k]}: ${a} to ${b}`), { bad: true });
      set[k] = n;
    } else set[k] = String(input[k]).slice(0, 4000);
  }
  if (set.footer !== undefined) set.footer = set.footer.trim().slice(0, 200) || DEFAULTS.footer; // there is always a way to say no
  if (set.waNumber) set.waNumber = require("./contacts").phone(set.waNumber) || bad("Your WhatsApp number is not valid");
  const all = { ...(await get()), ...set };
  if (all.gapMinSec > all.gapMaxSec) bad("The shortest pause is longer than the longest pause");
  if (all.startHour >= all.endHour) bad("The first hour is after the last hour");
  if (Object.keys(set).length) await setMeta("settings", set);
  return all;
}
const bad = (m) => { throw Object.assign(new Error(m), { bad: true }); };
const LABEL = { perAccount: "E-mails per account per day", allowedPerDay: "WhatsApp messages per day", gapMinSec: "Shortest pause (seconds)", gapMaxSec: "Longest pause (seconds)", startHour: "From hour", endHour: "To hour", reminderDays: "Reminder after days", closeDays: "Close after days" };
module.exports = { get, save, DEFAULTS };
