// Shared by all pages: small helpers, menu, dialogs, login state.
const $ = (id) => document.getElementById(id);
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Logged out meanwhile (time over, new password, switched off): back to the login page
const plainFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const res = await plainFetch(...args);
  if (res.status === 401) { window.location.href = '/login'; await new Promise(() => {}); }
  return res;
};
async function api(method, url, body) {
  const res = await fetch(url, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'The server did not answer. Try again.');
  return data;
}

function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } // above open windows
  t.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('show'), 4200);
}
async function copyText(text, done = 'Copied') {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { // http address without https: the old way
    const t = document.createElement('textarea');
    t.value = text; t.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(t); t.select();
    try { ok = document.execCommand('copy'); } catch (e2) { /* told below */ }
    t.remove();
  }
  showToast(ok ? done : 'Copying is blocked by the browser. Select the text instead.');
}

/** Question in a dialog -> true / false */
function ask({ title, text, yes, danger, only }) {
  const d = $('askDialog');
  $('askTitle').textContent = title;
  $('askText').textContent = text;
  $('askYes').textContent = yes || 'OK';
  $('askYes').className = danger ? 'btn danger' : 'btn primary';
  $('askNo').hidden = Boolean(only);
  d.returnValue = '';
  d.showModal();
  return new Promise((done) => d.addEventListener('close', () => done(d.returnValue === 'yes'), { once: true }));
}

/** 14:05 today, 23 Dec otherwise */
const shortTime = (iso) => { if (!iso) return ''; const d = new Date(iso), t = new Date(); return d.toDateString() === t.toDateString() ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-close]'); if (b) b.closest('dialog').close(); });
const whenText = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never');

// ---------- pages ----------
const PAGES = ['dash', 'mail', 'leads', 'unsent', 'sent', 'replies', 'whatsapp', 'templates', 'users', 'accounts', 'settings'], ADMIN_PAGES = ['users', 'accounts', 'settings'];
let me = null, waOn = false; // WhatsApp is hidden unless the server has WHATSAPP=on
const onPage = {}; // page name -> function that loads it 
function showPage() {
  const wanted = window.location.hash.slice(1);
  const page = PAGES.includes(wanted) && (waOn || wanted !== 'whatsapp') && (!ADMIN_PAGES.includes(wanted) || (me && me.role === 'admin')) ? wanted : 'dash';
  document.querySelectorAll('[data-page]').forEach((p) => { p.hidden = p.dataset.page !== page; });
  document.querySelectorAll('.rail a').forEach((a) => (a.hash === '#' + page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  window.scrollTo(0, 0);
  if ($('drawer').open) $('drawer').close(); // browser "Back" with an open lead
  Object.values(onPage).forEach((p) => p.leave && p.leave());
  if (onPage[page]) onPage[page].enter();
}
window.addEventListener('hashchange', showPage);

(async function start() {
  let off = false;
  try { const d = await (await fetch('/api/auth/me')).json(); me = d.user || null; off = d.loginOff; waOn = Boolean(d.whatsapp); } catch (e) { /* told below */ }
  if (!me) return showToast('The server does not answer. Start it and reload this page.');
  if (waOn) { document.body.classList.remove('no-wa'); $('answerFrom').insertAdjacentHTML('afterbegin', '<option value="whatsapp">WhatsApp</option>'); $('answerFrom').selectedIndex = 0; }
  $('meName').textContent = me.name || me.username;
  $('meRole').textContent = me.role === 'admin' ? 'Admin' : me.username;
  $('meMark').textContent = (me.name || me.username).slice(0, 1).toUpperCase();
  if (off) document.querySelectorAll('[data-login]').forEach((x) => x.remove()); // no login on this computer
  if (me.role !== 'admin') return showPage();
  document.querySelectorAll('[data-admin]').forEach((x) => { x.hidden = false; });
  const s = document.createElement('script');
  s.src = '/assets/admin.js';
  s.onload = showPage;
  document.body.appendChild(s);
})();

$('logoutBtn').addEventListener('click', async () => {
  try { await plainFetch('/api/auth/logout', { method: 'POST' }); } catch (e) { /* the login page tells */ }
  window.location.href = '/login';
});
$('themeBtn').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch (e) { /* only for this visit */ }
});
