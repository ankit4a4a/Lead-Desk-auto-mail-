/** Reachable without a login: stop link, privacy and terms pages, WhatsApp webhook. */
const express = require("express");
const crypto = require("crypto");
const config = require("../config");
const { col } = require("../db");
const leads = require("../services/leads");
const wa = require("../services/whatsapp");
const { stopKey } = require("../services/worker");
const router = express.Router();
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:17px/1.6 system-ui,sans-serif;color:#1a1d44;background:#f2f4fb;margin:0}main{max-width:620px;margin:12vh auto;padding:0 22px}button{font:600 16px system-ui;background:#2c46d8;color:#fff;border:0;border-radius:7px;padding:11px 20px;cursor:pointer}</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`;

async function leadOf(token) {
  const [id, key] = String(token).split(".");
  if (!/^[a-f0-9]{24}$/.test(id || "") || !key) return null;
  const want = Buffer.from(await stopKey(id)), got = Buffer.from(key);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? (await col("leads")).findOne({ _id: id }) : null;
}
// a page with a button: mail scanners open every link by themselves, that must not stop anything
router.get("/stop/:token", async (req, res, next) => { try {
  const l = await leadOf(req.params.token);
  if (!l) return res.status(404).send(page("This link is not valid", "<p>Reply STOP to the e-mail instead.</p>"));
  res.send(l.stop ? page("You will not get any more messages", "<p>Nothing else to do.</p>") : page("Stop all messages?", '<p>You will not get any more ' + (config.wa.on ? "e-mails or WhatsApp messages" : "e-mails") + ' from us.</p><form method="post"><button>Stop messages</button></form>'));
} catch (e) { next(e); } });
router.post("/stop/:token", async (req, res, next) => { try {
  const l = await leadOf(req.params.token);
  if (!l) return res.status(404).send(page("This link is not valid", ""));
  if (!l.stop) await leads.stop(l._id, "Used the stop link");
  res.send(page("Done", "<p>You will not get any more messages.</p>"));
} catch (e) { next(e); } });
router.get("/privacy", (req, res) => res.send(page("Privacy", "<p>This is a private tool of one team. It keeps names, companies, e-mail addresses and phone numbers of business contacts to write to them one by one.</p><p>Access to the team's own Gmail account is used only to send these e-mails and to find the answers to them. Mails that do not belong to a contact are not stored. Nothing is sold or passed on, and Google data is not used for advertising or to train AI.</p><p>Every e-mail says how to stop further messages. To have your data deleted, reply to the e-mail you got.</p>")));

router.get("/terms", (req, res) => res.send(page("Terms of service", "<p>This is a private tool of one team. Only people with an account given by its admin may use it.</p><p>It is used to write to business contacts one by one and to read their answers. Users must not send spam or misleading messages, and must stop writing to anybody who asks them to.</p><p>The tool is provided as it is, without any warranty. Access can be ended at any time. How data is handled is described on the <a href=\"/privacy\">privacy page</a>.</p>")));
router.get("/hooks/whatsapp", (req, res) => {
  const ok = config.wa.verify && req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === config.wa.verify;
  return ok ? res.type("text").send(String(req.query["hub.challenge"] || "")) : res.sendStatus(403);
});
router.post("/hooks/whatsapp", express.raw({ type: () => true, limit: "3mb" }), async (req, res) => {
  if (!wa.hookReady() || !Buffer.isBuffer(req.body) || !wa.signed(req.body, req.get("x-hub-signature-256"))) return res.sendStatus(403);
  let body; try { body = JSON.parse(req.body.toString("utf8")); } catch (e) { return res.sendStatus(400); }
  // an error answer makes Meta send the event again
  try { await wa.handle(body); res.sendStatus(200); } catch (e) { console.error("WhatsApp event:", require("../db").safeMessage(e)); res.sendStatus(500); }
});
module.exports = router;
