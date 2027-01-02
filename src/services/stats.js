/** Numbers for the dashboard: leads, e-mails sent, answers, and the last two weeks day by day. */
const config = require("../config");
const { col } = require("../db");
const leads = require("./leads");
const { dayOf } = require("./worker");
const DAY = 86400000;

async function overview(user, now = Date.now(), days = 14) {
  const seen = leads.seen(user), all = await col("leads"), msgs = await col("messages");
  const out = { ...seen, channel: "email", dir: "out", status: "sent" };
  const answers = { ...seen, dir: "in", kind: { $in: ["reply", "manual"] } }; // no bounces, no "out of office"
  const since = new Date(now - (days + 1) * DAY).toISOString();
  const perDay = async (match) => new Map((await msgs.aggregate([{ $match: { ...match, at: { $gte: since } } }, { $group: { _id: { $dateToString: { date: { $dateFromString: { dateString: "$at" } }, format: "%Y-%m-%d", timezone: config.timezone } }, n: { $sum: 1 } } }]).toArray()).map((r) => [r._id, r.n]));
  const [mails, reminders, mailed, replied, interested, whatsapp, sentBy, repliesBy] = await Promise.all([
    msgs.countDocuments(out), msgs.countDocuments({ ...out, kind: "reminder" }), msgs.distinct("leadId", out),
    all.countDocuments({ ...seen, lastInAt: { $type: "string" } }), all.countDocuments({ ...seen, outcome: "interested" }),
    msgs.countDocuments({ ...seen, channel: "whatsapp", dir: "out", status: "sent" }), perDay(out), perDay(answers)]);
  // share of the leads that got an e-mail, not of the e-mails (a reminder is not a second chance to count)
  const answered = mailed.length ? await all.countDocuments({ _id: { $in: mailed }, lastInAt: { $type: "string" } }) : 0;
  const list = Array.from({ length: days }, (_, i) => dayOf(now - (days - 1 - i) * DAY)).map((day) => ({ day, sent: sentBy.get(day) || 0, replies: repliesBy.get(day) || 0 }));
  return { mails, reminders, mailed: mailed.length, replied, rate: mailed.length ? answered / mailed.length : null, interested, whatsapp, days: list };
}
module.exports = { overview };
