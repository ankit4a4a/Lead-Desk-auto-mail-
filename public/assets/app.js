// Dashboard, Not sent, Sent, Replies, WhatsApp, texts.
let info = { senderName: '', waNumber: '', gmail: {} }, templates = [], dash = null;
const say = (id, text) => { $(id).textContent = text || ''; $(id).hidden = !text; };
const who = (l) => l.name || l.company || l.emails[0] || `+${l.phones[0]}`;
const OPEN = /\{(?:name|first_name|company|city|sender|whatsapp)\}/gi;
/** Same words as on the server. A detail that is missing gets a neutral word. */
const fill = (text, l) => text.replace(OPEN, (m) => ({ name: l.name || 'there', first_name: l.first || 'there', company: l.company || 'your company', city: l.city || 'your city', sender: info.senderName, whatsapp: info.waNumber && `https://wa.me/${info.waNumber}` }[m.slice(1, -1).toLowerCase()] || (!waOn && /^\{whatsapp\}$/i.test(m) ? '' : m)));
const waUrl = (l, text) => `https://wa.me/${l.mobile}?text=${encodeURIComponent(text)}`;
const optionsFor = (channel) => templates.filter((t) => t.channel === channel).map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
const act = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { showToast(e.message); } };
const pageNow = () => document.querySelector('[data-page]:not([hidden])').dataset.page;
async function loadTemplates() { templates = (await api('GET', '/api/templates')).templates; }
async function loadInfo() { info = await api('GET', '/api/info'); }
/** Numbers in the menu, Gmail warning, dashboard data. */
async function loadCounts() {
  dash = await api('GET', '/api/dash');
  const c = dash.counts; $('navLeads').textContent = c.unsent + c.sent + c.replied + c.failed || '';
  $('navUnsent').textContent = dash.counts.unsent || ''; $('navSent').textContent = dash.counts.sent + dash.counts.failed || '';
  $('navUnread').textContent = dash.unread; $('navUnread').hidden = !dash.unread;
  document.title = dash.unread ? `(${dash.unread}) Mail Sender` : 'Mail Sender';
  $('gmailNote').hidden = dash.gmail.connected;
  $('gmailNoteText').textContent = dash.gmail.problem || (me.role === 'admin' ? 'No Gmail account yet, so no e-mail can be sent.' : 'No Gmail account yet. Ask the admin to add one.');
  drawStrip();
}
/** Send to all, above the lists. */
function drawStrip() {
  const d = dash, [state] = lineState(d), html = `${d.inLine ? `<div><b>${plural(d.inLine, 'e-mail')} in line</b><span>${state}</span></div>` : `<div><b>${d.ready ? `${plural(d.ready, 'lead')} ${d.ready === 1 ? 'has' : 'have'} not got your e-mail` : 'Nobody is waiting for your e-mail'}</b><span>${d.message.saved ? `Subject: ${escapeHtml(d.message.subject)}` : 'Your e-mail is not written yet.'} <a href="#mail">${d.message.saved ? 'Change' : 'Write it'}</a></span></div>`}${d.ready ? `<button class="btn send" type="button" data-run="send">Send to ${d.inLine ? `${d.ready} more` : d.ready === 1 ? '1 lead' : `all ${d.ready}`}</button>` : ''}`;
  document.querySelectorAll('[data-strip]').forEach((x) => { if (x.dataset.is !== html) { x.innerHTML = html; x.dataset.is = html; } });
}
/** Whatever is on the screen is read again. */
async function refresh() {
  const p = pageNow();
  await Promise.all([p === 'dash' || p === 'mail' ? loadDash() : loadCounts(), p === 'accounts' ? loadBoxes() : null, p === 'replies' ? loadLeads() : null, tables[p] ? tables[p].load() : null]);
}
const WORDS = [['{first_name}', 'First name'], ['{name}', 'Full name'], ['{company}', 'Company'], ['{city}', 'City'], ['{sender}', 'My name'], ['{whatsapp}', 'WhatsApp button']];
document.querySelectorAll('[data-ins]').forEach((box) => {
  box.innerHTML = WORDS.map(([x, n]) => `<button type="button" class="fchip" data-word="${x}" title="${x}"${x === '{whatsapp}' ? ' data-wa-only' : ''}>${n}</button>`).join('');
  box.addEventListener('click', (ev) => { const w = ev.target.dataset.word; if (!w) return; const t = box.dataset.ins === 'mBody' && lastField === 'mSubject' && w !== '{whatsapp}' ? $('mSubject') : $(box.dataset.ins); t.setRangeText(w, t.selectionStart, t.selectionEnd, 'end'); t.focus(); t.dispatchEvent(new Event('input', { bubbles: true })); });
});

// ================= Dashboard =================
let lastField = 'mBody', changed = false;
const hour = (h) => `${h}:00`;
/** What happens next with the line, in one sentence. */
function lineState(d) {
  const nowHour = new Date().getHours(), again = `${nowHour >= d.hours[1] ? 'tomorrow ' : ''}at ${hour(d.hours[0])}`;
  if (d.paused) return ['Paused. Nothing goes out.', false];
  if (!d.gmail.connected) return ['Waits for a Gmail account. Add one under Gmail accounts.', false];
  if (!d.limits.accounts) return ['All accounts are switched off.', false];
  if (!d.open) return [`Goes on ${again}.`, false];
  if (d.limits.used >= d.limits.total) return [`Today's ${d.limits.total} are out. Goes on tomorrow at ${hour(d.hours[0])}.`, false];
  return [d.nextAt > Date.now() ? `Next e-mail at ${shortTime(new Date(d.nextAt).toISOString())}.` : 'Next e-mail in a moment.', true];
}
/** Reminders use the same daily limit, so a long list takes longer than list / limit. */
function daysFor(d, n) { const x = n / (d.limits.total || d.limits.perAccount), r = d.reminder.on ? d.reminder.days : Infinity; return Math.ceil(x > r ? 2 * x - r : x); }
const put = (id, html) => { if ($(id).dataset.is !== html) { $(id).innerHTML = html; $(id).dataset.is = html; } }; // only what changed: the envelope keeps moving
/** The switch and what it does right now. */
function drawAuto() {
  const d = dash, on = d.message.auto, run = d.inLine > 0, [state] = lineState(d), days = daysFor(d, run ? d.inLine : d.ready), none = !d.counts.unsent && !d.counts.sent && !d.counts.replied && !d.counts.failed;
  const long = days > 1 ? ` About ${days} days for all of them.` : '';
  if (!switching) $('autoMail').checked = on;
  $('autoTitle').textContent = `Auto mail is ${on ? 'on' : 'off'}`;
  $('autoText').textContent = run ? `${plural(d.inLine, 'e-mail')} in line. ${state}${d.paused ? '' : long}${d.local && !d.paused ? ' Keep this computer and the tool on.' : ''}`
    : d.paused ? 'Paused. Nothing goes out until you resume.'
    : on && !d.gmail.connected ? state
    : d.ready ? `${plural(d.ready, 'lead')} ${d.ready === 1 ? 'has' : 'have'} not got your e-mail. ${on ? 'Send it to them now.' : `Switch on and they get it one by one, up to ${d.limits.total || d.limits.perAccount} a day.${long}`}`
    : on ? 'Every lead you add gets your e-mail by itself.' : none ? 'Upload your leads, then switch this on.' : 'New leads wait under Not sent until you send.';
  put('goActs', [(run || d.paused) && me.role === 'admin' ? `<button class="btn on-dark" type="button" data-run="${d.paused ? 'resume' : 'pause'}">${d.paused ? 'Resume' : 'Pause'}</button>` : '', run ? '<button class="btn on-dark" type="button" data-run="cancel">Take all back</button>' : '',
    d.ready ? `<button class="btn send" type="button" data-run="send">Send to ${run ? `${d.ready} more` : d.ready === 1 ? '1 lead' : `all ${d.ready}`}</button>` : none ? '<button class="btn send" type="button" data-run="upload">Upload leads</button>' : ''].join(''));
}
function drawRoute() {
  const d = dash, c = d.counts, s = d.stats, [, moving] = lineState(d);
  const stop = (page, n, name, more) => `<a class="stop" href="#${page}"><b>${n}</b><span>${name}</span>${more}</a>`;
  put('route', `<div class="stops${d.inLine && moving ? ' moving' : ''}">${stop('leads', c.unsent + c.sent + c.replied + c.failed, 'Leads', `<small>${c.unsent} not sent yet</small>`)}<i class="way"><em></em></i>${stop('sent', s.mails, 'E-mails sent', `<small>${d.sentToday} today${s.reminders ? `, ${plural(s.reminders, 'reminder')} in all` : ''}</small>`)}<i class="way"><em></em></i>${stop('replies', s.replied, 'Replies', `${s.rate === null ? '' : `<small>${percent(s.rate)} of mailed leads</small>`}${d.unread ? `<small class="fresh">${d.unread} new</small>` : ''}`)}</div>
    <div class="quota"><span>Sent today: ${d.limits.used} of ${d.limits.total}</span>${me.role === 'admin' ? `<a href="#accounts">${plural(d.limits.accounts, 'Gmail account')}</a>` : ''}<span class="bar"><i style="width:${Math.min(100, (d.limits.used / (d.limits.total || 1)) * 100)}%"></i></span></div>`);
  const cell = (page, n, name, tone) => `<a href="#${page}"${n && tone ? ` class="${tone}"` : ''}><b>${n}</b><span>${name}</span></a>`;
  put('ledger', cell('unsent', c.unsent, 'Not sent') + cell('unsent', d.inLine, 'In line') + cell('sent', c.waiting, 'Waiting for an answer') + cell('sent', c.failed, 'Not delivered', 'bad') + cell('replies', s.interested, 'Interested', 'good') + (waOn ? cell('whatsapp', s.whatsapp, 'WhatsApp sent') : ''));
}
const percent = (x) => `${x > 0 && x < 0.1 ? (x * 100).toFixed(1).replace(/\.0$/, '') : Math.round(x * 100)}%`;
const dayName = (day, o) => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', o);
/** Two rows, one under the other: a few answers would vanish next to fifty e-mails on the same scale. */
function drawDays() {
  const list = dash.stats.days, row = (key, name) => {
    const top = Math.max(...list.map((x) => x[key])), sum = list.reduce((a, x) => a + x[key], 0), peak = list.findLastIndex((x) => x[key] === top);
    return `<div class="d-row ${key}"><p><b>${name}</b><span>${sum} in 14 days</span></p><div class="d-bars" aria-hidden="true">${list.map((x, i) => `<span data-day="${i}">${top && i === peak ? `<u>${top}</u>` : ''}<i style="height:${top ? (x[key] / top) * 100 : 0}%"></i></span>`).join('')}</div></div>`;
  };
  put('days', `${row('sent', 'E-mails sent')}${row('replies', 'Replies')}<div class="d-axis" aria-hidden="true">${list.map((x, i) => `<span>${i === list.length - 1 ? 'Today' : (list.length - 1 - i) % 3 ? '' : dayName(x.day, { day: 'numeric', month: 'short' })}</span>`).join('')}</div><div class="d-tip" hidden></div>
    <details><summary>Show as table</summary><table><thead><tr><th>Day</th><th class="num">E-mails sent</th><th class="num">Replies</th></tr></thead><tbody>${[...list].reverse().map((x) => `<tr><td>${dayName(x.day, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td class="num">${x.sent}</td><td class="num">${x.replies}</td></tr>`).join('')}</tbody></table></details>`);
}
$('days').addEventListener('pointermove', (ev) => {
  const at = ev.target.closest('[data-day]'), tip = $('days').querySelector('.d-tip'); if (!tip) return;
  tip.hidden = !at; $('days').querySelectorAll('.at').forEach((x) => x.classList.remove('at')); if (!at) return;
  const x = dash.stats.days[at.dataset.day], box = $('days').getBoundingClientRect(), b = at.getBoundingClientRect();
  $('days').querySelectorAll(`[data-day="${at.dataset.day}"]`).forEach((y) => y.classList.add('at'));
  tip.innerHTML = `<b>${dayName(x.day, { weekday: 'short', day: 'numeric', month: 'short' })}</b><span>${plural(x.sent, 'e-mail')} sent</span><span>${plural(x.replies, 'reply', 'replies')}</span>`;
  tip.style.left = `${Math.min(box.width - tip.offsetWidth, Math.max(0, b.left - box.left + b.width / 2 - tip.offsetWidth / 2))}px`;
});
$('days').addEventListener('pointerleave', () => { const t = $('days').querySelector('.d-tip'); if (t) t.hidden = true; $('days').querySelectorAll('.at').forEach((x) => x.classList.remove('at')); });
/** On: everybody who has not got it and every new lead. Off: the line is emptied, nothing starts by itself. */
let switching = false;
$('autoMail').addEventListener('change', async () => {
  const el = $('autoMail'), on = el.checked;
  if (switching) return;
  switching = true;
  try {
    if (on) {
      await readyToSend();
      if (!(await ask({ title: 'Switch auto mail on?', text: `Every lead you add gets your e-mail by itself.${dash.ready ? `\nThe ${plural(dash.ready, 'lead')} under Not sent ${dash.ready === 1 ? 'gets' : 'get'} it too.` : ''}\nUp to ${dash.limits.total} e-mails a day, between ${hour(dash.hours[0])} and ${hour(dash.hours[1])}.`, yes: 'Switch on' }))) return;
      const r = await api('PUT', '/api/mail', { auto: true, ...(me.role === 'admin' && dash.paused ? { paused: false } : {}) });
      showToast(`Auto mail is on${r.planned ? `, ${plural(r.planned, 'e-mail')} in line` : ''}.`);
    } else {
      if (dash.inLine && !(await ask({ title: 'Switch auto mail off?', text: `The ${plural(dash.inLine, 'e-mail')} in line ${dash.inLine === 1 ? 'does' : 'do'} not go out. These leads go back to Not sent.${dash.reminder.on ? '\nReminders have their own switch under Sending rules.' : ''}`, yes: 'Switch off' }))) return;
      const r = await api('PUT', '/api/mail', { auto: false, takeBack: true });
      showToast(`Auto mail is off${r.cancelled ? `, ${plural(r.cancelled, 'e-mail')} taken back` : ''}.`);
    }
  } catch (e) { showToast(e.message); } finally { switching = false; if (dash) el.checked = dash.message.auto; await act(refresh)(); }
});
async function loadDash(fresh) {
  await loadCounts();
  drawAuto(); drawRoute(); drawDays();
  const d = dash, admin = me.role === 'admin';
  if (fresh || !changed) {
    const now = () => ['mSubject', 'mBody', 'mName', 'mSign', 'mFoot'].map((id) => $(id).value).join('|') + $('mStop').checked, was = now();
    $('mSubject').value = d.message.subject; $('mBody').value = d.message.body; $('mName').value = d.senderName;
    $('mSign').value = d.signature; $('mFoot').value = d.footer; $('mStop').checked = d.stopLink;
    changed = false; mailState();
    if (fresh || was !== now()) preview();
  }
  $('mName').disabled = !admin;
  $('mFrom').textContent = d.gmail.email ? `<${d.gmail.email}>${d.gmail.count > 1 ? ` and ${d.gmail.count - 1} more` : ''}` : '';
  if (!$('testTo').value && document.activeElement !== $('testTo')) $('testTo').value = d.gmail.email || '';
  document.querySelector('[data-ins=mBody] [data-word="{whatsapp}"]').hidden = !d.waNumber;
  $('latest').innerHTML = d.latest.map((l) => `<li><button type="button" data-reply="${l.id}" class="${l.unread ? 'unread' : ''}"><span class="nm"><i>${escapeHtml(l.name || l.company || 'Lead')}</i></span><time>${shortTime(l.at)}</time><span class="last">${escapeHtml(l.text)}</span></button></li>`).join('') || '<li class="no-results">When somebody answers, it shows up here within two minutes.</li>';
  const f = $('rulesForm');
  if (!f.contains(document.activeElement) || document.activeElement.type === 'checkbox') { f.perAccount.value = d.limits.perAccount; f.startHour.value = d.hours[0]; f.endHour.value = d.hours[1]; f.reminderOn.checked = d.reminder.on; f.allowedPerDay.value = d.limits.whatsapp; [f.gapMinSec.value, f.gapMaxSec.value] = d.gap; f.reminderDays.value = d.reminder.days; }
  put('mailBrief', d.message.saved ? `Subject: ${escapeHtml(d.message.subject)}` : 'Not written yet. Write it before you send.');
}
const mailState = (t) => { $('mailState').textContent = t || (changed ? 'Not saved yet' : dash.message.saved ? 'Saved' : 'Change this example, then save it'); $('mailState').classList.toggle('open', changed); };
let looking, lookRun = 0;
async function preview() {
  drawSpam();
  const run = ++lookRun, m = await api('POST', '/api/mail/preview', { subject: $('mSubject').value, body: $('mBody').value, senderName: $('mName').value });
  if (run !== lookRun) return;
  const from = $('mName').value.trim() || dash.gmail.email || 'You';
  const text = escapeHtml(m.body).replace(/\{sender\}/gi, '<mark>your name is missing</mark>').replace(/\{whatsapp\}/gi, '<span class="wa-btn">Talk on WhatsApp</span>');
  $('preview').innerHTML = `<p class="pv-subject">${escapeHtml(m.subject) || 'No subject'}</p><div class="pv-from"><span class="mark small" aria-hidden="true">${escapeHtml(from.slice(0, 1).toUpperCase())}</span><div><b>${escapeHtml(from)}</b><small>to ${escapeHtml(m.email)}</small></div></div><p class="pv-body">${text}${$('mSign').value.trim() ? `\n\n${escapeHtml($('mSign').value.trim())}` : ''}</p><p class="pv-stop">${escapeHtml($('mFoot').value.trim() || dash.footer)}${$('mStop').checked ? '<br>Stop e-mails: <u>link</u>' : ''}</p>`;
}
$('mailForm').addEventListener('input', () => { changed = true; say('mailError'); mailState(); clearTimeout(looking); looking = setTimeout(act(preview), 250); });
for (const id of ['mSubject', 'mBody']) $(id).addEventListener('focus', () => { lastField = id; });
/** Things that spam filters and readers dislike. Advice only: nothing here stops an e-mail. */
const SPAMMY = /\b(?:100% ?(?:free|guaranteed?)?|free|guaranteed?|urgent|act now|limited time|last chance|click here|buy now|order now|winner|cash|earn money|extra income|risk[- ]free|lowest price|best price|discount|cheap|loan|credit card|congratulations|dear (?:sir|friend|customer))(?![\w])/gi;
function spamHints(subject, body, sign) {
  const all = `${body}\n${sign}`, out = [], letters = subject.replace(/\{[^}]*\}|[^a-z]/gi, ''), links = all.match(/https?:\/\/\S+|\bwww\.\S+/gi) || [];
  const words = [...new Set((`${subject}\n${body}`.match(SPAMMY) || []).map((w) => w.toLowerCase().trim()))];
  if (words.length) out.push(`Words that filters often dislike: ${words.slice(0, 6).join(', ')}.`);
  if (letters.length > 5 && letters.replace(/[^A-Z]/g, '').length > letters.length * 0.6) out.push('The subject is mostly CAPITALS. Write it normally.');
  if (/!/.test(subject) || /!{2,}|\?{2,}/.test(body)) out.push('Too many exclamation or question marks.');
  if (/^\s*(?:re|fwd?)\s*:/i.test(subject)) out.push('The subject looks like an answer ("Re:"), but this is a first e-mail.');
  if (subject.length > 70) out.push(`The subject has ${subject.length} characters. Under 60 reads best.`);
  if (/\b(?:bit\.ly|tinyurl\.com|goo\.gl|t\.co|cutt\.ly|rb\.gy|is\.gd|shorturl\.at)\//i.test(all)) out.push('Short links (bit.ly and others) are a strong spam sign. Use the full address.');
  if (links.length > 1) out.push(`${links.length} links. One at most, better none in a first e-mail.`);
  if (!/\{(?:first_name|name|company)\}/i.test(subject + body)) out.push('Everybody gets the same text. Put in the first name or the company.');
  if (body.trim().split(/\s+/).length > 200) out.push('The text is long. 50 to 150 words work best.');
  return out;
}
function drawSpam() {
  const list = spamHints($('mSubject').value, $('mBody').value, $('mSign').value);
  put('spamCheck', list.length ? `<b>Spam check: ${plural(list.length, 'thing')} to change</b><ul>${list.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '<b>Spam check: the text looks fine</b><p>This looks at the text only. Send yourself a test to see where it lands.</p>');
  $('spamCheck').classList.toggle('ok', !list.length);
}
async function saveMail() {
  const r = await api('PUT', '/api/mail', { subject: $('mSubject').value, body: $('mBody').value, ...(me.role === 'admin' ? { senderName: $('mName').value } : {}) });
  if (me.role === 'admin') await api('PUT', '/api/admin/settings', { signature: $('mSign').value, footer: $('mFoot').value, stopLink: $('mStop').checked });
  changed = false;
  await loadDash(true);
  return r.message.changed;
}
$('mailForm').addEventListener('submit', async (ev) => {
  ev.preventDefault(); $('mailSave').disabled = true;
  try { const n = await saveMail(); showToast(n ? `Saved. The ${plural(n, 'e-mail')} in line changed too.` : 'E-mail saved.'); } catch (e) { say('mailError', e.message); } finally { $('mailSave').disabled = false; }
});
/** Before anything goes out: a name and a saved text. */
async function readyToSend() {
  if (!dash) await loadCounts();
  if (!dash.gmail.connected) { window.location.hash = me.role === 'admin' ? 'accounts' : 'dash'; throw new Error('Add a Gmail account first.'); }
  if (changed) { window.location.hash = 'mail'; throw new Error('Your e-mail has changes that are not saved. Save it first, then send.'); }
  if (!dash.message.saved) { window.location.hash = 'mail'; throw new Error('Write your e-mail first.'); }
  if (/\{sender\}/i.test(dash.message.subject + dash.message.body) && !dash.senderName.trim()) { window.location.hash = 'mail'; setTimeout(() => $('mName').focus(), 50); throw new Error('Enter your name next to "From" first.'); }
}
async function sendTo(n, ids) {
  await readyToSend();
  if (!(await ask({ title: `Send to ${plural(n, 'lead')}?`, text: `Subject: ${dash.message.subject}\nThey go out one by one between ${hour(dash.hours[0])} and ${hour(dash.hours[1])}, up to ${dash.limits.total} e-mails a day. Nobody gets it twice.`, yes: n === 1 ? 'Send e-mail' : `Send to ${n}` }))) return false;
  const r = await api('POST', '/api/send-all', ids ? { ids } : {});
  showToast(!r.planned ? 'None of these leads can get it: no working e-mail address, or it is already in line.' : `${plural(r.planned, 'e-mail')} in line${ids && r.leads < n ? `, ${plural(n - r.leads, 'lead')} left out` : ''}. They go out by themselves while the tool is running.`);
  await refresh();
  return true;
}
document.addEventListener('click', act(async (ev) => {
  const b = ev.target.closest('[data-run]'); if (!b) return;
  b.disabled = true;
  try {
    const k = b.dataset.run;
    if (k === 'send') await sendTo(dash.ready);
    if (k === 'upload') openUpload();
    if (k === 'pause' || k === 'resume') { await api('PUT', '/api/admin/settings', { paused: k === 'pause' }); await refresh(); }
    if (k === 'cancel' && await ask({ title: `Take back ${plural(dash.inLine, 'e-mail')}?`, text: 'These leads go back to Not sent. What is already out stays sent.', yes: 'Take back' })) { const r = await api('POST', '/api/send-all/cancel'); showToast(`${plural(r.cancelled, 'e-mail')} taken back.`); await refresh(); }
  } finally { b.disabled = false; }
}));
$('testForm').addEventListener('submit', act(async (ev) => {
  ev.preventDefault(); $('testGo').disabled = true; $('testGo').textContent = 'Sending';
  try {
    if (me.role === 'admin' && $('mName').value !== dash.senderName) { await api('PUT', '/api/admin/settings', { senderName: $('mName').value }); await loadCounts(); }
    if (/\{sender\}/i.test($('mSubject').value + $('mBody').value) && !dash.senderName.trim()) { $('mName').focus(); throw new Error('Enter your name next to "From" first.'); }
    const r = await api('POST', '/api/mail/test', { to: $('testTo').value, subject: $('mSubject').value, body: $('mBody').value }); showToast(`Test sent to ${r.to}. Look in the inbox, and in Spam.`);
  } finally { $('testGo').disabled = false; $('testGo').textContent = 'Send test'; }
}));
$('rulesForm').addEventListener('submit', (ev) => ev.preventDefault());
$('rulesForm').addEventListener('change', async (ev) => {
  const el = ev.target;
  try {
    await api('PUT', '/api/admin/settings', /^gap/.test(el.name) ? { gapMinSec: el.form.gapMinSec.value, gapMaxSec: el.form.gapMaxSec.value } : { [el.name]: el.type === 'checkbox' ? el.checked : el.value }); showToast('Rule saved.');
  } catch (e) { el.blur(); showToast(e.message); }
  if (el.type !== 'checkbox') el.blur();
  await act(loadDash)();
});
$('latest').addEventListener('click', act(async (ev) => { const b = ev.target.closest('[data-reply]'); if (!b) return; wanted = b.dataset.reply; window.location.hash = 'replies'; }));

// ================= Not sent, Sent =================
const badge = (kind, text, why) => `<span class="badge ${kind}"${why ? ` title="${escapeHtml(why)}"` : ''}>${text}</span>`;
const stateOf = {
  unsent: (l) => (l.stop ? badge('bad', 'Do not contact') : l.mail && ['approved', 'sending'].includes(l.mail.status) ? badge('line', l.mail.status === 'sending' ? 'Sending' : 'In line') : !l.emails.some((e) => e !== l.badEmail) ? badge('', 'No e-mail') : l.mail ? badge('bad', 'Check Sent folder', l.mail.error) : badge('ready', 'Ready')),
  sent: (l) => (l.stage === 'failed' ? badge('bad', 'Not delivered', l.mail && l.mail.error) : l.stop ? badge('bad', 'Do not contact') : l.stage === 'closed' ? badge('', l.lastInAt ? 'Closed' : 'No answer') : l.mail && l.mail.status === 'approved' ? badge('line', l.mail.kind === 'reminder' ? 'Reminder in line' : 'Next one in line') : badge('good', l.reminders ? 'Reminder sent' : l.lastChannel === 'whatsapp' ? 'Sent on WhatsApp' : 'Sent')),
};
function table(name, { filters, empty, pick }) {
  const box = $(`${name}Box`); let list = [], more = false, limit = 100, run = 0, wait, total = 0; const picked = new Set(), sendable = (l) => l.stage === 'new' && !l.stop && !(l.mail && ['approved', 'sending'].includes(l.mail.status)) && l.emails.some((e) => e !== l.badEmail);
  box.innerHTML = `<div class="bar-top"><input class="search" type="search" placeholder="Search name, company, e-mail, number" aria-label="Search"><div class="chips" role="group" aria-label="Show">${filters.map(([v, n], i) => `<button type="button" class="fchip" data-f="${v}" aria-pressed="${!i}">${n}</button>`).join('')}</div><span class="push"></span>${pick ? '<button class="btn quiet-danger del-sel" type="button" hidden>Delete</button><button class="btn send-sel primary" type="button" hidden></button>' : ''}</div>${pick ? '<label class="all-row"><input type="checkbox"><span>Select all</span></label>' : ''}<ul class="rows"></ul>`;
  const q = (s) => box.querySelector(s), ul = q('.rows'), all = q('.all-row input'), send = q('.send-sel');
  let filter = filters[0][0];
  const drawPick = () => { if (!pick) return; const n = list.filter((l) => picked.has(l.id) && sendable(l)).length; q('.del-sel').hidden = !picked.size; send.hidden = !n; send.textContent = `Send to ${plural(n, 'lead')}`; all.checked = list.length > 0 && picked.size === list.length; all.indeterminate = picked.size > 0 && picked.size < list.length; q('.all-row span').textContent = picked.size ? `${picked.size} selected` : total ? `Select all${more ? ` ${list.length} shown` : ''}` : 'Select all'; q('.all-row').hidden = !list.length; };
  const draw = () => {
    ul.innerHTML = list.map((l) => `<li class="row${pick ? '' : ' nopick'}">${pick ? `<input type="checkbox" data-pick="${l.id}" aria-label="Select ${escapeHtml(who(l))}"${picked.has(l.id) ? ' checked' : ''}>` : ''}<button type="button" data-open="${l.id}"><span class="r-who"><b>${escapeHtml(who(l))}</b><small>${escapeHtml([l.name ? l.company : '', l.city].filter(Boolean).join(', '))}</small></span><span class="r-mail">${escapeHtml(l.emails[0] || (l.phones[0] ? `+${l.phones[0]}` : ''))}</span><span class="r-state">${stateOf[name](l)}${l.allowed ? badge('good', 'Allowed') : ''}</span><time>${shortTime(name === 'sent' ? l.lastOutAt || l.updatedAt : l.createdAt)}</time></button>${pick ? `<span class="r-act">${sendable(l) ? `<button class="btn small" type="button" data-one="${l.id}" aria-label="Send to ${escapeHtml(who(l))}">Send</button>` : ''}</span>` : ''}</li>`).join('')
      + (more ? `<li class="no-results"><button class="btn small" type="button" data-more>Show more (${total - list.length} left)</button></li>` : '')
      || `<li class="no-results">${q('.search').value || filter !== filters[0][0] ? 'Nothing found. Try another search.' : empty}</li>`;
    drawPick();
  };
  const load = async () => {
    const me2 = ++run, [stage, only] = filter.split('|'), d = await api('GET', `/api/leads?${new URLSearchParams({ stage, only: only || '', q: q('.search').value.trim(), limit })}`);
    if (me2 !== run) return;
    list = d.leads; more = d.more; total = d.total;
    for (const id of [...picked]) if (!list.some((l) => l.id === id)) picked.delete(id);
    const focus = ul.contains(document.activeElement) ? document.activeElement.dataset : null;
    draw();
    if (focus) ul.querySelector(focus.open ? `[data-open="${focus.open}"]` : focus.pick ? `[data-pick="${focus.pick}"]` : 'x')?.focus();
  };
  q('.search').addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(act(load), 250); });
  q('.chips').addEventListener('click', act(async (ev) => { const b = ev.target.closest('[data-f]'); if (!b) return; filter = b.dataset.f; limit = 100; q('.chips').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b)); await load(); }));
  ul.addEventListener('click', act(async (ev) => { if (ev.target.closest('[data-more]')) { limit = Math.min(500, limit + 200); return load(); } const one = ev.target.closest('[data-one]'); if (one) return sendTo(1, [one.dataset.one]); const b = ev.target.closest('[data-open]'); if (b) await openLead(b.dataset.open); }));
  if (pick) {
    ul.addEventListener('change', (ev) => { const id = ev.target.dataset.pick; if (!id) return; if (ev.target.checked) picked.add(id); else picked.delete(id); drawPick(); });
    all.addEventListener('change', () => { picked.clear(); if (all.checked) list.forEach((l) => picked.add(l.id)); draw(); });
    send.addEventListener('click', act(async () => { send.disabled = true; const go = list.filter((l) => picked.has(l.id) && sendable(l)).map((l) => l.id); try { if (await sendTo(go.length, go)) { picked.clear(); draw(); } } finally { send.disabled = false; } }));
    q('.del-sel').addEventListener('click', act(async () => { if (!(await ask({ title: `Delete ${plural(picked.size, 'lead')}?`, text: 'The leads and their conversations are deleted here. This cannot be undone.', yes: 'Delete', danger: true }))) return; const r = await api('POST', '/api/leads/delete', { ids: [...picked] }); picked.clear(); showToast(`${plural(r.deleted, 'lead')} deleted.`); await refresh(); }));
  }
  return { load };
}
stateOf.leads = (l) => (l.stage === 'new' ? stateOf.unsent(l) : l.stage === 'replied' ? badge('new', 'Replied') : stateOf.sent(l));
const tables = {
  leads: table('leads', { pick: true, filters: [['', 'All'], ['new', 'Not sent'], ['waiting,closed', 'Sent'], ['replied', 'Replied'], ['failed', 'Not delivered']], empty: 'No leads yet. Upload the file from your scraper, or add one by hand.' }),
  unsent: table('unsent', { pick: true, filters: [['new', 'All'], ['new|allowed', 'Allowed'], ['new|stop', 'Do not contact']], empty: 'Nobody is left. Upload or add new leads.' }),
  sent: table('sent', { filters: [['waiting,closed,failed', 'All'], ['waiting', 'Waiting for an answer'], ['closed', 'No answer'], ['failed', 'Not delivered']], empty: 'Nothing sent yet. Press "Send to all" on the dashboard.' }),
};

// ================= Replies =================
let rows = [], openId = null, current = null, listRun = 0, wanted = null, limit = 100;
const nobody = () => { openId = current = null; $('desk').classList.remove('reading'); $('leadSide').innerHTML = '<p class="pick-one">Choose a reply to read the conversation and answer.</p>'; };
async function loadLeads() {
  const run = ++listRun, d = await api('GET', `/api/leads?${new URLSearchParams({ stage: 'replied', q: $('leadSearch').value.trim(), only: $('leadOnly').value, limit })}`);
  if (run !== listRun) return;
  rows = d.leads;
  $('leadList').innerHTML = rows.map((l) => `<li class="lead-row${l.unread ? ' unread' : ''}${l.id === openId ? ' active' : ''}"><button type="button" data-open="${l.id}"><span class="nm"><i>${escapeHtml(who(l))}</i></span><time>${shortTime(l.lastInAt || l.updatedAt)}</time><span class="co">${escapeHtml([l.name ? l.company : '', { interested: 'interested', later: 'later', not_interested: 'not interested' }[l.outcome], l.stop ? 'do not contact' : ''].filter(Boolean).join(', '))}</span><span class="last">${escapeHtml(l.lastText)}</span></button></li>`).join('')
    + (d.more ? '<li class="no-results"><button class="btn small" type="button" data-more>Show more</button></li>' : '') || `<li class="no-results">${$('leadSearch').value || $('leadOnly').value ? 'Nothing found. Try another search.' : 'No replies yet. When a lead answers, it shows up here within two minutes.'}</li>`;
  const now = rows.find((l) => l.id === openId);
  if (now && current && now.updatedAt !== current.lead.updatedAt) openLead(openId, true).catch(() => {});
}
$('leadList').addEventListener('click', act(async (ev) => { if (ev.target.closest('[data-more]')) { limit = Math.min(500, limit + 200); return loadLeads(); } const b = ev.target.closest('[data-open]'); if (b) await openLead(b.dataset.open); }));
let typing; $('leadSearch').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(act(loadLeads), 250); });
$('leadOnly').addEventListener('change', act(loadLeads));
$('syncBtn').addEventListener('click', act(async () => {
  $('syncBtn').disabled = true;
  try { const r = await api('POST', '/api/sync'); showToast(!r.connected ? 'Gmail is not connected.' : r.replies ? `${plural(r.replies, 'new reply', 'new replies')}` : 'No new replies.'); await refresh(); } finally { $('syncBtn').disabled = false; }
}));
$('drawer').addEventListener('click', (ev) => { if (ev.target === $('drawer')) $('drawer').close(); }); // next to the panel
$('drawer').addEventListener('close', () => { if (pageNow() !== 'replies') nobody(); });

// ---- one lead ----
const HOW = { email: 'E-mail', whatsapp: 'WhatsApp', phone: 'Phone' };
function bubble(m) {
  if (m.kind === 'bounce') return `<p class="event">${escapeHtml(m.body)} ${shortTime(m.at)}</p>`;
  if (m.status === 'draft') return `<p class="event">An old draft. It does not go out.</p>`;
  if (m.status === 'cancelled') return `<p class="event">Not sent: ${escapeHtml(m.error || 'removed')}</p>`;
  const plan = m.status === 'approved' || m.status === 'sending';
  const note = [HOW[m.channel], m.kind === 'auto' && m.dir === 'in' ? 'automatic reply' : '', m.kind === 'reminder' ? 'reminder' : '', m.dir === 'out' && m.byName ? m.byName : '', plan ? 'in line' : whenText(m.at), m.wa === 'read' ? 'read' : m.wa === 'delivered' ? 'delivered' : ''].filter(Boolean).join(', ');
  return `<div class="msg ${m.dir}${plan ? ' planned' : ''}${m.status === 'failed' ? ' failed' : ''}">${m.subject && m.dir === 'out' && m.kind !== 'reply' ? `<p class="subj">${escapeHtml(m.subject)}</p>` : ''}<p>${escapeHtml(m.body)}</p><small>${escapeHtml(note)}${m.status === 'failed' ? `. Failed: ${escapeHtml(m.error)}` : ''}</small></div>`;
}
async function openLead(id, quiet) {
  const d = await api('GET', `/api/leads/${id}${quiet ? '?peek=1' : ''}`), same = openId === id && current;
  const wasUnread = d.lead.unread && !quiet; // refreshed by itself: stays bold until somebody clicks
  current = d; openId = id;
  const l = d.lead;
  const head = `<button class="icon-btn back" type="button" data-do="back" aria-label="Back to the list"><svg viewBox="0 0 24 24"><path d="M14 5l-7 7 7 7"/></svg></button><div><h2>${escapeHtml(who(l))}</h2>
    <div class="facts">${l.name && l.company ? `<span>${escapeHtml(l.company)}</span>` : ''}${l.city ? `<span>${escapeHtml(l.city)}</span>` : ''}${l.emails.map((e) => `<button type="button" data-copy="${escapeHtml(e)}"${e === l.badEmail ? ' style="text-decoration:line-through"' : ''}>${escapeHtml(e)}</button>`).join('')}${l.phones.map((p) => `<button type="button" data-copy="+${p}">+${p}</button>`).join('')}</div>${l.note ? `<div class="facts">${escapeHtml(l.note)}</div>` : ''}
    <div class="lead-tags"><select data-do="outcome" aria-label="Result"><option value="">No result yet</option>${[['interested', 'Interested'], ['later', 'Later'], ['not_interested', 'Not interested']].map(([v, n]) => `<option value="${v}"${l.outcome === v ? ' selected' : ''}>${n}</option>`).join('')}</select>
    ${l.stop ? `<span class="badge bad" title="${escapeHtml(l.stopWhy || '')}">Do not contact</span><button class="btn small" type="button" data-do="unstop">Undo</button>` : `${l.allowed ? `<span class="badge good" title="${escapeHtml(l.allowedNote)}">Allowed</span><button class="btn small" type="button" data-do="unallow">Undo</button>` : '<button class="btn small" type="button" data-do="allow">Mark as Allowed</button>'}<button class="btn small" type="button" data-do="stop">Do not contact</button>`}
    ${l.stage === 'closed' ? '<button class="btn small" type="button" data-do="reopen">Open again</button>' : l.stage === 'waiting' ? '<button class="btn small" type="button" data-do="close">Close</button>' : ''}</div></div>
    <button class="btn small" type="button" data-do="edit">Edit</button>`;
  const talk = d.messages.map(bubble).join('') || '<p class="event">Nothing was sent yet.</p>';
  if (same && $('talk')) { $('leadHead').innerHTML = head; if ($('talk').innerHTML !== talk) { $('talk').innerHTML = talk; $('talk').scrollTop = 1e6; } }
  else $('leadSide').innerHTML = `<div class="lead-head" id="leadHead">${head}</div><div class="talk" id="talk">${talk}</div><form class="write" id="write" novalidate></form>`;
  if (!quiet || !same) { $('talk').scrollTop = 1e6; drawWrite(waOn && (l.lastChannel === 'whatsapp' || !l.emails.some((e) => e !== l.badEmail)) ? 'whatsapp' : 'email'); if (pageNow() === 'replies') $('desk').classList.add('reading'); else if (!$('drawer').open) $('drawer').showModal(); }
  if (wasUnread) { const r = rows.find((x) => x.id === id); if (r) r.unread = false; loadCounts().catch(() => {}); }
  document.querySelectorAll('.lead-row').forEach((x) => { const on = x.querySelector('[data-open]')?.dataset.open === id; x.classList.toggle('active', on); if (on && !quiet) x.classList.remove('unread'); });
}
let channel = 'email';
function drawWrite(ch) {
  channel = ch;
  const l = current.lead, w = $('write');
  if (l.stop) { w.innerHTML = '<p class="hint">This lead does not want to be contacted.</p>'; return; }
  const talked = current.messages.some((m) => m.channel === 'email' && m.threadId && ['sent', 'received'].includes(m.status)), direct = l.stage === 'replied' && talked, can = ch === 'email' ? l.emails.some((e) => e !== l.badEmail) : l.mobile || current.waOpen;
  w.innerHTML = `<div class="write-top"><div class="leadtoggle" data-wa-only role="group" aria-label="Write by"><button type="button" data-ch="email" aria-pressed="${ch === 'email'}">E-mail</button><button type="button" data-ch="whatsapp" aria-pressed="${ch === 'whatsapp'}">WhatsApp</button></div>${can ? `<select id="wTpl" aria-label="Template"><option value="">Use a template</option>${optionsFor(ch)}</select>` : ''}<button type="button" class="btn small" data-do="answer">Save their answer</button></div>
    ${!can ? `<p class="hint">${ch === 'email' ? 'No working e-mail address. Add one with Edit.' : 'No mobile number. Add one with Edit.'}</p>` : `${ch === 'email' && !talked ? '<input id="wSubject" maxlength="200" placeholder="Subject" aria-label="Subject">' : ''}<textarea id="wBody" rows="4" placeholder="Write to ${escapeHtml(l.first || who(l))}" aria-label="Text"></textarea>
    <div class="write-acts">${ch === 'email' ? `<span class="hint">${direct ? 'Goes out now, in the same conversation.' : 'Goes out by itself in the next free slot.'}</span><button class="btn primary" type="submit">${direct ? 'Send' : 'Send e-mail'}</button>` : current.waOpen ? '<span class="hint">Goes out now through the WhatsApp API.</span><button class="btn primary" type="submit">Send</button>' : '<span class="hint">Opens the chat with this text. Press send there, then "Mark as sent".</span><button type="button" class="btn" data-do="waSent">Mark as sent</button><button type="button" class="btn primary" data-do="waOpen">Open WhatsApp</button>'}</div>`}`;
}
const text = () => { const t = fill($('wBody').value.trim(), current.lead), left = t.match(OPEN); if (!t) throw new Error('Enter a text first.'); if (left) throw new Error(`Fill in ${left[0]} first.`); return t; };
const change = async (body) => { await api('PATCH', `/api/leads/${openId}`, body); await openLead(openId, true); drawWrite(channel); await refresh(); };
const logged = async (dir, ch, body) => { await api('POST', `/api/leads/${openId}/log`, { channel: ch, dir, body }); await openLead(openId, true); drawWrite(ch === 'phone' ? channel : ch); await refresh(); };
$('leadSide').addEventListener('pointerdown', act(async () => { if (current && current.lead.unread) { current.lead.unread = false; await api('GET', `/api/leads/${openId}`); await refresh(); } }));
$('leadSide').addEventListener('click', act(async (ev) => {
  const c = ev.target.closest('[data-copy]'); if (c) return copyText(c.dataset.copy);
  const ch = ev.target.closest('[data-ch]'); if (ch) return drawWrite(ch.dataset.ch);
  const b = ev.target.closest('button[data-do]'); if (!b) return;
  const l = current.lead;
  switch (b.dataset.do) {
    case 'back': $('desk').classList.remove('reading'); $('drawer').close(); break;
    case 'edit': editLead(l); break;
    case 'allow': say('allowError'); $('allowNote').value = ''; $('allowDialog').showModal(); break;
    case 'unallow': await change({ allowed: false }); break;
    case 'stop': if (await ask({ title: `Never write to ${who(l)} again?`, text: 'Planned messages are removed and this lead gets nothing more.', yes: 'Do not contact', danger: true })) await change({ stop: true }); break;
    case 'unstop': if (await ask({ title: 'Allow contact again?', text: `Reason until now: ${l.stopWhy || 'unknown'}. Do this only if the lead wants it.`, yes: 'Allow contact' })) await change({ stop: false }); break;
    case 'close': await change({ stage: 'closed' }); break;
    case 'reopen': await change({ stage: l.lastInAt ? 'replied' : 'new' }); break;
    case 'answer': say('answerError'); $('answerText').value = ''; $('answerDialog').showModal(); break;
    case 'waOpen': window.open(waUrl(l, text()), '_blank', 'noopener'); break;
    case 'waSent': await logged('out', 'whatsapp', text()); showToast('Saved as sent.'); break;
    default:
  }
}));
$('leadSide').addEventListener('change', act(async (ev) => {
  if (ev.target.dataset.do === 'outcome') return change({ outcome: ev.target.value || null });
  if (ev.target.id === 'wTpl') { const t = templates.find((x) => x.id === ev.target.value); if (t) { $('wBody').value = fill(t.body, current.lead); if ($('wSubject')) $('wSubject').value = fill(t.subject, current.lead); } }
}));
$('leadSide').addEventListener('submit', act(async (ev) => {
  ev.preventDefault();
  const b = ev.target.querySelector('[type=submit]'); if (!b || b.disabled) return;
  const t = $('wBody').value.trim(); if (!t) throw new Error('Enter a text first.');
  b.disabled = true;
  try {
    const r = await api('POST', `/api/leads/${openId}/send`, { channel, subject: $('wSubject') ? $('wSubject').value : '', body: t });
    showToast(r.status === 'sent' ? 'Sent.' : 'In line. It goes out by itself.');
    await openLead(openId, true); drawWrite(channel); await refresh();
  } finally { b.disabled = false; }
}));
$('allowForm').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await change({ allowed: true, allowedNote: $('allowNote').value }); $('allowDialog').close(); } catch (e) { say('allowError', e.message); } });
$('answerForm').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await logged('in', $('answerFrom').value, $('answerText').value); $('answerDialog').close(); } catch (e) { say('answerError', e.message); } });

// ---- add / edit ----
let editing = null;
function editLead(l) {
  editing = l || null; say('leadError');
  $('leadTitle').textContent = l ? 'Edit lead' : 'Add lead';
  for (const [id, v] of [['lName', l?.name], ['lCompany', l?.company], ['lCity', l?.city], ['lNote', l?.note], ['lEmail', l?.emails.join(', ')], ['lPhone', l?.phones.map((p) => `+${p}`).join(', ')]]) $(id).value = v || '';
  $('leadDelete').hidden = !l; $('leadSaveNext').hidden = Boolean(l);
  if (!$('leadDialog').open) $('leadDialog').showModal();
  $('lName').focus();
}
document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => editLead()));
$('leadForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const again = ev.submitter === $('leadSaveNext'), v = (id) => $(id).value.trim(), b = { name: v('lName'), company: v('lCompany'), city: v('lCity'), note: v('lNote') };
  const bad = [...v('lEmail').split(/[,;\s]+/).filter((x) => x && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)), ...v('lPhone').split(/[,;]+/).filter((x) => x.trim() && x.replace(/\D/g, '').length < 10)];
  if (bad.length) return say('leadError', `Check "${bad[0].trim()}".`);
  try {
    if (editing) { await change({ ...b, emails: v('lEmail').replace(/\s+/g, ','), phones: v('lPhone') }); $('leadDialog').close(); return; }
    const r = await api('POST', '/api/leads', { ...b, email: v('lEmail').replace(/\s+/g, ','), phone: v('lPhone') });
    showToast(`${who(r.lead)} saved${r.planned ? ' and in line for your e-mail' : ''}.`);
    if (again) editLead(); else $('leadDialog').close();
    await refresh();
  } catch (e) { say('leadError', e.message); }
});
$('leadDelete').addEventListener('click', act(async () => {
  if (!(await ask({ title: `Delete ${who(editing)}?`, text: 'The lead and the whole conversation are deleted here. This cannot be undone. To stop messages, use "Do not contact" instead.', yes: 'Delete lead', danger: true }))) return;
  await api('DELETE', `/api/leads/${editing.id}`);
  $('leadDialog').close(); nobody(); $('drawer').close();
  await refresh();
}));

// ---- upload a file, or paste rows ----
let upload = { files: [], other: false }, upRun = 0;
const fromFile = () => upload.files.length > 0;
/** One request per file; the numbers are added up. */
async function sendUpload(save) {
  if (!fromFile()) return api('POST', '/api/leads/import', { text: $('pasteText').value, save });
  const sum = { rows: [] };
  for (const f of upload.files) {
    const res = await fetch(`/api/leads/file?${new URLSearchParams({ ...(save ? { save: 1 } : {}), ...(upload.other ? { other: 1 } : {}) })}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f }), d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${upload.files.length > 1 ? `${f.name}: ` : ''}${d.error || 'The server did not answer. Try again.'}`);
    for (const [k, v] of Object.entries(d)) if (Array.isArray(v)) { sum[k] = sum[k] || []; sum[k].push(...v.filter((x) => k === 'rows' || !sum[k].some((y) => y.as === x.as && y.from === x.from))); } else sum[k] = (sum[k] || 0) + v;
  }
  return sum;
}
/** What the tool understood, in one look. */
function setBy(d) {
  const cols = d.columns || [], by = [...new Set(cols.map((x) => x.as))].map((as) => `<span><b>${as}</b> ${cols.filter((x) => x.as === as).map((x) => escapeHtml(x.from)).join(', ')}</span>`).join('');
  const did = [d.joined ? `${plural(d.joined, 'row')} joined: same person, all e-mails kept on one lead` : '', d.typos ? `${plural(d.typos, 'e-mail address', 'e-mail addresses')} corrected (like gmail.con)` : ''].filter(Boolean);
  return (by ? `<div class="set-by">${by}</div>` : '') + (did.length ? `<p>${did.join('. ')}.</p>` : '');
}
async function lookUpload() {
  const run = ++upRun; say('upError'); $('upSave').disabled = true;
  if (!fromFile() && !$('pasteText').value.trim()) { $('upPreview').innerHTML = ''; return; }
  $('upPreview').innerHTML = '<p class="up-sum">Reading the list</p>';
  try {
    const d = await sendUpload(false); if (run !== upRun) return;
    const left = [d.twice ? `${d.twice} already in the tool or twice in the list` : '', d.skipped ? `${d.skipped} without e-mail and number` : '', d.stop ? `${d.stop} asked not to be contacted` : '', d.others && !upload.other ? `${d.others} marked "Other" by the scraper` : ''].filter(Boolean), onlyNo = d.good - d.mail;
    $('upPreview').innerHTML = `<div class="up-sum"><b>${plural(d.good, 'new lead')}</b><p>${d.good ? `${d.mail} can get your e-mail${onlyNo ? `, ${onlyNo} only ${onlyNo === 1 ? 'has' : 'have'} a number` : ''}.` : 'Nothing new to save.'}${left.length ? ` Left out: ${left.join(', ')}.` : ''}</p>${setBy(d)}${d.others ? `<label class="pick"><input type="checkbox" id="upOther"${upload.other ? ' checked' : ''}> Take the ${d.others} marked "Other" too</label>` : ''}</div>${d.rows.length ? `<div class="import-box"><table><thead><tr><th>Name</th><th>Company</th><th>City</th><th>E-mail</th><th>Phone</th></tr></thead><tbody>${d.rows.slice(0, 60).map((r) => `<tr class="${r.problem ? 'bad' : ''}"><td>${escapeHtml(r.name)}${r.problem ? `<br><small>${r.problem}, is left out</small>` : ''}</td><td>${escapeHtml(r.company)}</td><td>${escapeHtml(r.city)}</td><td>${r.emails.map(escapeHtml).join('<br>')}</td><td class="nowrap">${r.phones.map((p) => `+${p}`).join('<br>')}</td></tr>`).join('')}</tbody></table></div>${d.total > d.rows.length ? `<p class="hint">Some of ${d.total} rows are shown.</p>` : ''}` : ''}`;
    $('upSave').disabled = !d.good; $('upSave').textContent = d.good ? `Save ${plural(d.good, 'lead')}` : 'Save leads';
  } catch (e) { if (run === upRun) { $('upPreview').innerHTML = ''; say('upError', e.message); } }
}
function openUpload(files) {
  upload = { files: [], other: false }; upRun++; $('upFile').value = $('pasteText').value = ''; $('upPreview').innerHTML = ''; $('pasteBox').open = false; say('upError');
  $('upName').textContent = 'Choose a file or drop it here'; $('upSave').disabled = true; $('upSave').textContent = 'Save leads';
  if (!$('upDialog').open) $('upDialog').showModal();
  if (files) takeFiles(files);
}
function takeFiles(list) {
  const files = [...list]; if (!files.length) return;
  upload = { files, other: false }; $('pasteText').value = ''; $('pasteBox').open = false;
  $('upName').textContent = files.length > 1 ? `${files.length} files chosen` : files[0].name;
  const big = files.find((f) => f.size > 15 * 1024 * 1024);
  if (big) { $('upPreview').innerHTML = ''; $('upSave').disabled = true; return say('upError', `${big.name} is larger than 15 MB. Split it into smaller files.`); }
  lookUpload();
}
document.querySelectorAll('[data-upload]').forEach((b) => b.addEventListener('click', () => openUpload()));
$('upFile').addEventListener('change', () => takeFiles($('upFile').files));
let pasting; $('pasteText').addEventListener('input', () => { clearTimeout(pasting); upRun++; $('upSave').disabled = true; if (fromFile()) { upload.files = []; $('upFile').value = ''; $('upName').textContent = 'Choose a file or drop it here'; } pasting = setTimeout(lookUpload, 350); });
$('upPreview').addEventListener('change', (ev) => { if (ev.target.id === 'upOther') { upload.other = ev.target.checked; lookUpload(); } });
// a file dropped anywhere never replaces the page
const hasFile = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files'), dropOk = () => me && (pageNow() === 'leads' || $('upDialog').open) && !document.querySelector('dialog[open]:not(#upDialog)');
document.addEventListener('dragover', (ev) => { if (!hasFile(ev)) return; ev.preventDefault(); document.body.classList.toggle('dragging', dropOk()); });
document.addEventListener('dragleave', (ev) => { if (!ev.relatedTarget) document.body.classList.remove('dragging'); });
document.addEventListener('drop', (ev) => { if (!hasFile(ev)) return; ev.preventDefault(); document.body.classList.remove('dragging'); if (dropOk()) { if ($('upDialog').open) takeFiles(ev.dataTransfer.files); else openUpload(ev.dataTransfer.files); } });
$('upSave').addEventListener('click', async () => {
  $('upSave').disabled = true; $('upSave').textContent = 'Saving';
  try {
    const d = await sendUpload(true);
    $('upDialog').close(); showToast(`${plural(d.added, 'lead')} saved${d.planned ? `, ${d.planned} in line for your e-mail` : ''}.`);
    if (pageNow() !== 'leads') window.location.hash = 'leads'; else await refresh();
  } catch (e) { say('upError', `${e.message} Leads that were saved already are not saved twice.`); $('upSave').disabled = false; $('upSave').textContent = 'Save leads'; }
});

// ================= WhatsApp =================
let wa = null, waAt = 0, waTpl = '';
async function loadWa() { wa = await api('GET', '/api/whatsapp/list'); waAt = 0; drawWa(); }
function drawWa() {
  const l = wa.leads[waAt], tpls = templates.filter((t) => t.channel === 'whatsapp'), t = tpls.find((x) => x.id === waTpl) || tpls[0];
  $('waBox').innerHTML = `${wa.today >= 20 ? `<div class="note warn">${wa.today} messages today. WhatsApp blocks numbers that write to many strangers. Go on tomorrow.</div>` : ''}
  <div class="panel-box wa-card">${l ? `<div><h2>${escapeHtml(who(l))}</h2><div class="facts">${[l.name ? l.company : '', l.city, `+${l.mobile}`].filter(Boolean).map((x) => `<span>${escapeHtml(x)}</span>`).join('')}</div></div>
    ${tpls.length > 1 ? `<div class="field"><label for="waTpl">Template</label><select id="waTpl">${tpls.map((x) => `<option value="${x.id}"${x === t ? ' selected' : ''}>${escapeHtml(x.name)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label for="waText">Message</label><textarea id="waText" rows="6">${escapeHtml(t ? fill(t.body, l) : '')}</textarea></div>
    <div class="wa-acts"><button class="btn primary big" type="button" data-wa="open">Open WhatsApp</button><button class="btn big" type="button" data-wa="sent">Sent, next</button><button class="btn big" type="button" data-wa="skip">Skip</button><button class="btn quiet-danger" type="button" data-wa="stop">Do not contact</button></div>
    <span class="hint">${wa.total - waAt} left, ${wa.today} sent today</span>` : '<h2>All done</h2><p class="quiet">No lead with a mobile number is waiting for a first WhatsApp message.</p>'}</div>
  ${wa.auto ? autoCard(wa.auto) : ''}
  <div class="sec-head"><h2>Bulk message to Allowed leads</h2></div>
  <div class="panel-box wa-card">${wa.api ? `<p class="quiet">${plural(wa.allowed, 'Allowed lead')} with a mobile number. Meta needs a template that it has approved, and charges for marketing messages.</p><div class="two-f"><div class="field"><label for="campName">Template name at Meta</label><input id="campName" autocapitalize="none" spellcheck="false" placeholder="new_offer"></div><div class="field"><label for="campLang">Language</label><input id="campLang" value="en" maxlength="6"></div></div><div class="field"><label for="campParams">Values for {{1}}, {{2}} ... one per line</label><textarea id="campParams" rows="3" placeholder="{first_name}"></textarea></div><div><button class="btn primary" type="button" data-wa="camp">Send to Allowed leads</button></div>` : '<p class="quiet">This needs WhatsApp\'s official API. The admin adds the keys on the server, the README shows how.</p>'}</div>`;
}
function autoCard(a) {
  return `<div class="sec-head"><h2>Auto WhatsApp</h2></div>
  <div class="panel-box wa-card">${a.problem ? `<div class="note warn">Switched off: ${escapeHtml(a.problem)}</div>` : ''}
    <p class="quiet">${a.on ? `On. ${plural(a.waiting, 'message')} in line. New Allowed leads are added by themselves.` : 'Off. Switch on and every Allowed lead gets your approved template by itself.'}</p>
    ${wa.api ? `<div class="two-f"><div class="field"><label for="autoName">Template name at Meta</label><input id="autoName" autocapitalize="none" spellcheck="false" value="${escapeHtml(a.name)}"></div><div class="field"><label for="autoLang">Language</label><input id="autoLang" maxlength="6" value="${escapeHtml(a.lang)}"></div></div><div class="field"><label for="autoParams">Values for {{1}}, {{2}} ... one per line</label><textarea id="autoParams" rows="3" placeholder="{first_name}">${escapeHtml(a.params.join('\n'))}</textarea></div><div><button class="btn primary" type="button" data-wa="auto">${a.on ? 'Switch auto WhatsApp off' : 'Switch auto WhatsApp on'}</button></div>` : '<p class="quiet">First add the WhatsApp API keys on the server.</p>'}</div>`;
}
$('waBox').addEventListener('change', (ev) => { if (ev.target.id === 'waTpl') { waTpl = ev.target.value; drawWa(); } });
$('waBox').addEventListener('click', act(async (ev) => {
  const b = ev.target.closest('[data-wa]'); if (!b) return;
  const l = wa.leads[waAt], kind = b.dataset.wa;
  const msg = () => { const t = fill($('waText').value.trim(), l), left = t.match(OPEN); if (!t) throw new Error('Enter a text first.'); if (left) throw new Error(`Fill in ${left[0]} first.`); return t; };
  if (kind === 'open') window.open(waUrl(l, msg()), '_blank', 'noopener');
  if (kind === 'sent') { b.disabled = true; try { await api('POST', `/api/leads/${l.id}/log`, { channel: 'whatsapp', dir: 'out', body: msg() }); } finally { b.disabled = false; } wa.today++; waAt++; if (waAt >= wa.leads.length) await loadWa(); else drawWa(); }
  if (kind === 'skip') { waAt++; drawWa(); }
  if (kind === 'stop') { await api('PATCH', `/api/leads/${l.id}`, { stop: true }); waAt++; drawWa(); }
  if (kind === 'auto') {
    const on = !wa.auto.on;
    if (on && !(await ask({ title: 'Switch auto WhatsApp on?', text: 'Allowed leads get the template by themselves. Meta charges for each marketing message.', yes: 'Switch on' }))) return;
    await api('POST', '/api/whatsapp/auto', { on, name: $('autoName').value, lang: $('autoLang').value, params: $('autoParams').value.split('\n') });
    showToast(on ? 'Auto WhatsApp is on.' : 'Auto WhatsApp is off.');
    await loadWa();
  }
  if (kind === 'camp') {
    if (!(await ask({ title: `Send to ${plural(wa.allowed, 'Allowed lead')}?`, text: 'Meta charges for each marketing message. Leads who already got this template are left out.', yes: 'Send messages' }))) return;
    const r = await api('POST', '/api/whatsapp/campaign', { name: $('campName').value, lang: $('campLang').value, params: $('campParams').value.split('\n') });
    showToast(`${plural(r.made, 'message')} planned${r.open ? `, ${r.open} left out: a value is missing` : ''}.`);
  }
}));

// ================= Templates =================
let tpl = null;
async function drawTemplates() { await loadTemplates(); $('tplList').innerHTML = templates.map((t) => `<div class="tpl"><div><b>${escapeHtml(t.name)}</b> <span class="badge">${HOW[t.channel]}</span>${t.subject ? `<p><b>${escapeHtml(t.subject)}</b></p>` : ''}<p>${escapeHtml(t.body)}</p></div>${t.mine ? `<button class="btn small" type="button" data-tpl="${t.id}">Edit</button>` : ''}</div>`).join('') || '<p class="no-results">No templates yet. Add the text you send most often.</p>'; }
function editTpl(t) { tpl = t; say('tplError'); $('tplTitle').textContent = t ? 'Edit template' : 'Add template'; $('tName').value = t?.name || ''; $('tChannel').value = t?.channel || 'email'; $('tSubject').value = t?.subject || ''; $('tBody').value = t?.body || ''; $('tplDelete').hidden = !t; $('tSubjectRow').hidden = $('tChannel').value !== 'email'; $('tplDialog').showModal(); }
$('tChannel').addEventListener('change', () => { $('tSubjectRow').hidden = $('tChannel').value !== 'email'; });
$('tplAdd').addEventListener('click', () => editTpl(null));
$('tplList').addEventListener('click', (ev) => { const b = ev.target.closest('[data-tpl]'); if (b) editTpl(templates.find((t) => t.id === b.dataset.tpl)); });
$('tplForm').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('POST', '/api/templates', { id: tpl?.id, name: $('tName').value, channel: $('tChannel').value, subject: $('tSubject').value, body: $('tBody').value }); $('tplDialog').close(); showToast('Template saved.'); await drawTemplates(); } catch (e) { say('tplError', e.message); } });
$('tplDelete').addEventListener('click', act(async () => { if (await ask({ title: `Delete "${tpl.name}"?`, text: 'E-mails that are already prepared stay as they are.', yes: 'Delete template', danger: true })) { await api('DELETE', `/api/templates/${tpl.id}`); $('tplDialog').close(); await drawTemplates(); } }));

// ================= pages =================
/** The conversation is one panel: on Replies next to the list, elsewhere it slides in from the side. */
function hostSide(page) { if ($('drawer').open) $('drawer').close(); const h = page === 'replies' ? $('sideHost') : $('drawer'); if ($('leadSide').parentNode !== h) h.appendChild($('leadSide')); nobody(); }
/** The dashboard moves once when it is opened, not at every refresh. */
let entered;
const still = matchMedia('(prefers-reduced-motion: reduce)');
function countUp() {
  if (still.matches) return;
  document.querySelectorAll('.stop b, .ledger b').forEach((el) => {
    const end = Number(el.textContent), from = performance.now();
    if (!end) return;
    const step = (now) => { const x = Math.min(1, (now - from) / 900); el.textContent = Math.round(end * (1 - (1 - x) ** 3)); if (x < 1) requestAnimationFrame(step); };
    step(from);
  });
}
const dashPage = document.querySelector('[data-page=dash]');
onPage.dash = {
  enter: act(async () => {
    hostSide('dash'); clearTimeout(entered); dashPage.classList.add('enter');
    try { await Promise.all([loadDash(), loadInfo(), loadTemplates()]); countUp(); } finally { entered = setTimeout(() => dashPage.classList.remove('enter'), 1600); }
  }),
  leave: () => dashPage.classList.remove('enter'),
};
onPage.mail = { enter: act(async () => { await Promise.all([loadDash(), loadInfo()]); await preview(); }) };
for (const p of ['leads', 'unsent', 'sent']) onPage[p] = { enter: act(async () => { hostSide(p); await Promise.all([tables[p].load(), loadCounts(), loadInfo(), loadTemplates()]); }) };
onPage.replies = { enter: act(async () => { hostSide('replies'); await Promise.all([loadTemplates(), loadInfo(), loadLeads(), loadCounts()]); const id = wanted; wanted = null; if (id) await openLead(id); }) };
onPage.whatsapp = { enter: act(async () => { await Promise.all([loadTemplates(), loadInfo(), loadCounts()]); await loadWa(); }) };
onPage.templates = { enter: act(async () => { await Promise.all([loadInfo(), loadCounts()]); await drawTemplates(); }) };
setInterval(() => { // sent e-mails and new answers show up without reloading
  if (!me || document.hidden || document.querySelector('dialog[open]:not(#drawer)')) return;
  refresh().catch(() => {});
  if ($('drawer').open && openId) openLead(openId, true).catch(() => {});
}, 15000);
window.addEventListener('beforeunload', (ev) => { if (changed) ev.preventDefault(); });
