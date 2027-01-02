// Only loaded for the admin: users and settings.
let users = [], user = null;
async function loadUsers() {
  users = (await api('GET', '/api/admin/users')).users;
  $('userRows').innerHTML = users.map((u) => `<tr><td><b class="cell-main">${escapeHtml(u.name || u.username)}</b><small>${escapeHtml(u.username)}${u.deleted ? ', deleted' : u.active ? '' : ', switched off'}</small></td><td class="num">${plural(u.leads, 'lead').replace(/ .*/, '')}<span class="sr"> leads</span></td><td class="num wide">${u.sent}</td><td class="num wide">${u.replied}</td><td class="num wide">${u.interested}</td><td class="wide">${u.admin ? '' : whenText(u.lastLoginAt)}</td><td class="acts-cell">${u.admin || u.deleted ? '' : `<button class="btn small" type="button" data-user="${u.id}">Edit</button>`}</td></tr>`).join('');
}
const newPass = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 55]).join('');
function editUser(u) {
  user = u; say('userError');
  $('userTitle').textContent = u ? 'Edit user' : 'Add user'; $('uName').value = u?.name || ''; $('uUsername').value = u?.username || ''; $('uPassword').value = u ? '' : newPass();
  $('uPasswordLabel').textContent = u ? 'New password (empty = no change)' : 'Password'; $('uActiveRow').hidden = $('uDelete').hidden = !u; $('uActive').checked = u ? u.active : true; $('uSave').textContent = u ? 'Save changes' : 'Create user';
  $('userDialog').showModal();
}
$('userAdd').addEventListener('click', () => editUser(null));
$('uGenerate').addEventListener('click', () => { $('uPassword').value = newPass(); });
$('userRows').addEventListener('click', (ev) => { const b = ev.target.closest('[data-user]'); if (b) editUser(users.find((u) => u.id === b.dataset.user)); });
$('userForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const password = $('uPassword').value.trim(), b = { name: $('uName').value, username: $('uUsername').value, ...(password ? { password } : {}), ...(user ? { active: $('uActive').checked } : {}) };
  try {
    const r = await api(user ? 'PATCH' : 'POST', user ? `/api/admin/users/${user.id}` : '/api/admin/users', b);
    $('userDialog').close(); await loadUsers();
    if (password) { $('ldText').textContent = `${window.location.origin}\nUsername: ${r.user.username}\nPassword: ${password}`; $('loginDialog').showModal(); } else showToast('Saved.');
  } catch (e) { say('userError', e.message); }
});
$('ldCopy').addEventListener('click', () => copyText($('ldText').textContent, 'Login copied'));
$('uDelete').addEventListener('click', act(async () => {
  if (!(await ask({ title: `Delete ${user.name || user.username}?`, text: 'The user can no longer log in. The leads and conversations move to you.', yes: 'Delete user', danger: true }))) return;
  const r = await api('DELETE', `/api/admin/users/${user.id}`); $('userDialog').close(); showToast(`User deleted. ${plural(r.moved, 'lead')} moved to you.`); await loadUsers();
}));

const code = (t) => `<div class="codebox"><code>${escapeHtml(t)}</code><button class="btn small" type="button" data-copy="${escapeHtml(t)}">Copy</button></div>`;
async function loadSettings() {
  const { settings: s, whatsapp: w, local } = await api('GET', '/api/admin/settings');
  for (const el of $('setForm').elements) if (el.name) { if (el.type === 'checkbox') el.checked = s[el.name]; else el.value = el.name === 'waNumber' && s.waNumber ? `+${s.waNumber}` : s[el.name]; }
  $('waApi').innerHTML = `<p class="hint" style="margin-top:12px">WhatsApp API: ${w.api ? (w.hook ? 'on, answers are saved by themselves.' : 'on, but WA_VERIFY_TOKEN and WA_APP_SECRET are missing, so answers cannot come in.') : 'not set up. WhatsApp works with one click per lead.'}</p>${w.api ? `<p class="hint">Webhook address for Meta:</p>${code(w.url)}` : ''}${local ? '<p class="hint">The tool runs on your computer, so e-mails say "Reply STOP" instead of a stop link.</p>' : ''}`;
}
// ---- sending accounts (on the dashboard) ----
let boxes = null;
async function loadBoxes() {
  boxes = await api('GET', '/api/admin/mailboxes');
  const { app: a, accounts, perAccount } = boxes, on = accounts.filter((x) => x.on && !x.problem).length;
  $('boxSum').textContent = on ? `${plural(on, 'account')}, up to ${on * perAccount} e-mails a day` : '';
  put('boxList', accounts.map((x) => `<li><div class="box-who"><b>${escapeHtml(x.email)}</b><small class="${x.problem || x.rest ? 'bad' : ''}">${escapeHtml(x.problem || (x.rest ? `${x.rest.why.replace(/\.$/, '')}. Goes on ${shortTime(new Date(x.rest.until).toISOString())}.` : !x.on ? 'Switched off. Replies still come in.' : x.today >= perAccount ? 'Full for today' : 'Ready'))}</small></div>
    <div class="box-use"><span>${x.today} of ${perAccount} today</span><span class="bar"><i style="width:${Math.min(100, (x.today / perAccount) * 100)}%"></i></span></div>
    <label class="switch"><input type="checkbox" data-on="${escapeHtml(x.email)}"${x.on ? ' checked' : ''} aria-label="Send from ${escapeHtml(x.email)}"><span></span></label>
    <button class="btn small quiet-danger" type="button" data-remove="${escapeHtml(x.email)}">Remove</button></li>`).join('') || `<li class="box-none">No account yet. ${a.saved ? 'Press "Add Gmail account".' : 'First save the Google Client ID and secret below, then add your accounts.'}</li>`);
  $('boxAdd').hidden = !a.saved;
  $('boxHint').textContent = a.saved ? 'Google asks you to choose the account. Repeat for every account.' : '';
  $('gRedirect').textContent = boxes.redirect;
  if (!$('keyForm').contains(document.activeElement) && !$('gSecret').value) { $('gId').value = a.id || ''; $('gSecret').placeholder = a.saved ? 'Saved. Leave empty to keep it.' : ''; }
  if ((!a.saved || !accounts.length) && !$('keyBox').dataset.seen) $('keyBox').open = true;
  $('keyBox').dataset.seen = 1;
}
$('gCopy').addEventListener('click', () => copyText(boxes.redirect));
$('keyForm').addEventListener('submit', async (ev) => {
  ev.preventDefault(); say('keyError');
  try { await api('PUT', '/api/admin/google-app', { id: $('gId').value, secret: $('gSecret').value }); $('gSecret').value = ''; document.activeElement.blur(); $('keyBox').open = false; showToast('Keys saved. Now add your Gmail accounts.'); await reloadBoxes(); } catch (e) { say('keyError', e.message); }
});
$('boxList').addEventListener('change', act(async (ev) => { const email = ev.target.dataset.on; if (!email) return; await api('PATCH', `/api/admin/mailboxes/${encodeURIComponent(email)}`, { on: ev.target.checked }); ev.target.blur(); await reloadBoxes(); }));
$('boxList').addEventListener('click', act(async (ev) => {
  const email = ev.target.dataset.remove;
  if (!email || !(await ask({ title: `Remove ${email}?`, text: 'Nothing more is sent from it and its replies are not fetched. Reminders for its conversations are dropped. You can add it again.', yes: 'Remove', danger: true }))) return;
  await api('DELETE', `/api/admin/mailboxes/${encodeURIComponent(email)}`); showToast('Account removed.'); await reloadBoxes();
}));
/** Back from Google. */
function saidByGoogle() {
  const said = new URLSearchParams(window.location.search).get('gmail');
  if (said) { history.replaceState(null, '', '/#accounts'); showToast(said === 'ok' ? 'Gmail account added.' : said === 'setup' ? 'Save the Google Client ID and secret first.' : said); }
}
saidByGoogle();
document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-page=settings] [data-copy]'); if (b) copyText(b.dataset.copy); });
$('setForm').addEventListener('submit', async (ev) => {
  ev.preventDefault(); say('setError');
  const b = {}; for (const el of ev.target.elements) if (el.name) b[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  try { await api('PUT', '/api/admin/settings', b); showToast('Settings saved.'); await Promise.all([loadSettings(), loadCounts(), loadInfo()]); } catch (e) { say('setError', e.message); }
});
onPage.users = { enter: act(loadUsers) };
onPage.accounts = { enter: act(async () => { await Promise.all([loadBoxes(), loadCounts()]); }) };
const reloadBoxes = () => Promise.all([loadBoxes(), loadCounts()]);
onPage.settings = { enter: act(async () => { await Promise.all([loadSettings(), loadCounts(), loadInfo()]); }) };

// ---- AI rewrite (on the E-mail page) ----
function showAi(a) {
  $('aiOn').checked = a.on; $('aiProvider').value = a.provider; $('aiEvery').value = a.every;
  $('aiKey').value = ''; $('aiKey').placeholder = a.hasKey ? 'Saved. Leave empty to keep it.' : '';
  say('aiError', a.problem || '');
}
const loadAi = act(async () => showAi((await api('GET', '/api/admin/ai')).ai));
const enterMail = onPage.mail.enter;
onPage.mail = { enter: () => { enterMail(); loadAi(); } };
$('aiForm').addEventListener('submit', async (ev) => {
  ev.preventDefault(); say('aiError');
  try {
    showAi((await api('PUT', '/api/admin/ai', { on: $('aiOn').checked, provider: $('aiProvider').value, every: $('aiEvery').value, key: $('aiKey').value })).ai);
    showToast('AI rewrite saved.');
  } catch (e) { say('aiError', e.message); }
});
$('aiTry').addEventListener('click', async () => {
  say('aiError'); $('aiTry').disabled = true;
  try {
    const r = await api('POST', '/api/admin/ai/try', { subject: $('mSubject').value, body: $('mBody').value });
    $('aiSampleSubject').textContent = r.subject; $('aiSampleBody').textContent = r.body; $('aiSample').hidden = false;
  } catch (e) { say('aiError', e.message); }
  $('aiTry').disabled = false;
});
