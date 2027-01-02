/** Templates: {name} {first_name} {company} {city} {sender} {whatsapp}. What is unknown stays visible as {company}. */
const { firstName } = require("./contacts");
const { wa } = require("../config");
const LEFT = /\{(?:name|first_name|company|city|sender|whatsapp)\}/gi;
function fill(text, lead, s, { keepButton = true } = {}) {
  const v = { name: lead.name, first_name: lead.name ? firstName(lead.name) : "", company: lead.company, city: lead.city, sender: s.senderName };
  return String(text || "").replace(LEFT, (m) => {
    const k = m.slice(1, -1).toLowerCase();
    if (k === "whatsapp" && !wa.on) return "";
    if (k === "whatsapp") return s.waNumber ? (keepButton ? "{whatsapp}" : waLink(lead, s)) : m;
    return v[k] ? String(v[k]) : m;
  });
}
/** Placeholders that are still open: such a message must not go out. */
const missing = (text, s) => [...new Set(String(text || "").match(LEFT) || [])].filter((m) => m.toLowerCase() !== "{whatsapp}" || !s.waNumber);
// the code tells which lead writes, also from another number
const waLink = (lead, s) => `https://wa.me/${s.waNumber}?text=${encodeURIComponent(`Hello, I got your e-mail. (Ref ${lead.ref})`)}`;
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** -> { text, html } of the finished e-mail */
function render(body, lead, s, stopUrl, { foot: withFoot = true } = {}) {
  const link = s.waNumber ? waLink(lead, s) : null;
  const line = (s.footer || 'Not interested? Reply "STOP" and I will not write again.').trim();
  const foot = stopUrl ? `${line}\nStop e-mails: ${stopUrl}` : line;
  const sign = s.signature.trim();
  const text = `${body.replace(/\{whatsapp\}/gi, link ? `Talk on WhatsApp: ${link}` : "")}${sign ? `\n\n${sign}` : ""}${withFoot ? `\n\n--\n${foot}` : ""}\n`;
  const html = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`).replace(/\n/g, "<br>\n");
  const button = link ? `<a href="${esc(link)}" style="display:inline-block;background:#1a7f4b;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Talk on WhatsApp</a>` : "";
  return { text, html: `<div style="font:15px/1.55 Arial,sans-serif;color:#222">${html(body).replace(/\{whatsapp\}/gi, button)}${sign ? `<br><br>${html(sign)}` : ""}${withFoot ? `<p style="font-size:12px;color:#777;margin-top:28px">${esc(line)}${stopUrl ? `<br><a href="${esc(stopUrl)}" style="color:#777">Stop e-mails</a>` : ""}</p>` : ""}</div>` };
}
module.exports = { fill, missing, render, waLink };
