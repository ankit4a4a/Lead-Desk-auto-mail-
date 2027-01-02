const $ = (id) => document.getElementById(id);

// ================= The robot =================
// Letters come in on the belt, the robot stamps them, an answer comes out. Odd things are thrown away.
const robot = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const add = (parent, tag, attrs) => { const el = document.createElementNS(NS, tag); for (const k in attrs) el.setAttribute(k, attrs[k]); (typeof parent === 'string' ? $(parent) : parent).appendChild(el); return el; };
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { sin, cos, abs, PI, min, max, exp } = Math;
  const COLORS = ['#ffd83d', '#ff6b7f', '#5cc8ff', '#7ce0a8'];
  const TOP = 705; // top of the belt
  const GAP = 240; // distance between two things on the belt
  const PEOPLE = [['Asha Rao', 'Kesar Foods', 'Yes, call me!'], ['Vikram Shetty', 'Orbit Robotics', 'Send details'], ['Divya Menon', 'Taru Textiles', 'Sounds good!'], ['Imran Qureshi', 'Saffron Stays', 'Let us talk'], ['Neha Joshi', 'Nilgiri Labs', 'What does it cost?'], ['Rohit Bansal', 'Bluepeak Solar', 'Tomorrow at 4?']]; // invented
  const smooth = (x) => { const v = max(0, min(1, x)); return v * v * (3 - 2 * v); };

  // ---- machine room ----
  function gear(x, y, r, teeth, dir) {
    let d = '';
    for (let i = 0; i < teeth * 4; i++) { const a = (i / (teeth * 4)) * 2 * PI, q = i % 4 < 2 ? r : r * 0.83; d += `${i ? 'L' : 'M'}${(q * cos(a)).toFixed(1)} ${(q * sin(a)).toFixed(1)}`; }
    const h = r * 0.36;
    return { x, y, dir: dir * 14 / teeth, el: add('gears', 'path', { d: `${d}ZM${h} 0A${h} ${h} 0 1 0 ${-h} 0A${h} ${h} 0 1 0 ${h} 0Z`, 'fill-rule': 'evenodd' }) };
  }
  const gears = [gear(70, 250, 150, 14, 1), gear(262, 78, 92, 9, -1), gear(748, 330, 170, 16, -1), gear(610, 95, 84, 8, 1), gear(20, 560, 105, 10, -1), gear(790, 590, 95, 9, 1)];
  add('belt', 'rect', { x: -400, y: TOP, width: 1600, height: 98, fill: '#0f1136' });
  const rollers = Array.from({ length: 11 }, (_, i) => { const g = add('belt', 'g', {}); g.innerHTML = '<circle r="30" fill="#5a62b8"/><circle r="21" fill="#8b93d8"/><path d="M-21 0H21M0 -21V21" stroke="#5a62b8" stroke-width="6"/><circle r="7" fill="#0f1136"/>'; return { g, x: -200 + i * 120 }; });
  add('belt', 'rect', { x: -400, y: TOP, width: 1600, height: 17, fill: '#454ca8' });
  const cleats = Array.from({ length: 24 }, () => add('belt', 'rect', { y: TOP, width: 22, height: 17, fill: '#ffd83d', opacity: 0.9 }));

  // ---- what lies on the belt (0/0 = middle of its lower edge) ----
  const paper = '<g class="raw"><rect x="-88" y="-112" width="176" height="112" rx="9" fill="#fff"/><path d="M-84 -106L0 -46L84 -106" fill="none" stroke="#a9b1ec" stroke-width="7" stroke-linejoin="round"/><path d="M-84 -6L-26 -58M84 -6L26 -58" stroke="#d5daf6" stroke-width="6"/><rect x="50" y="-34" width="24" height="24" rx="3" fill="#ff6b7f"/></g>';
  const card = ([name, firm, answer], c) => `<g class="lead"><rect x="-101" y="-112" width="202" height="112" rx="13" fill="#fff"/><rect x="-101" y="-112" width="202" height="112" rx="13" fill="none" stroke="${c}" stroke-width="6"/><circle cx="-66" cy="-70" r="21" fill="${c}"/><circle cx="-66" cy="-76" r="8" fill="#1a1d44"/><path d="M-80 -58C-78 -69 -54 -69 -52 -58Z" fill="#1a1d44"/><text x="-37" y="-73" font-size="18" font-weight="800" fill="#1a1d44">${name}</text><text x="-37" y="-53" font-size="14.5" font-weight="600" fill="#5a6085">${firm}</text><text x="-87" y="-18" font-size="16" font-weight="800" fill="#0c7350">${answer}</text><circle cx="74" cy="-23" r="14" fill="#16a06e"/><path d="M67 -23l5 5 9-10" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  const ODD = [
    ['A duck is not a letter!', '<path d="M-62 -42C-66 -8 -40 0 0 0C44 0 62 -20 58 -58C44 -46 26 -46 14 -52C32 -62 34 -100 2 -104C-28 -106 -42 -82 -30 -58C-44 -54 -56 -54 -62 -42Z" fill="#ffd83d"/><path d="M-32 -84L-62 -78C-60 -66 -44 -64 -31 -69Z" fill="#ff8a3d"/><circle cx="-12" cy="-84" r="6" fill="#1a1d44"/><path d="M4 -36C18 -18 40 -22 44 -38" stroke="#f0a81a" stroke-width="6" fill="none" stroke-linecap="round"/>'],
    ['Who ordered a donut?', '<circle cx="0" cy="-54" r="54" fill="#e0a05e"/><path d="M0 -102C30 -102 49 -80 47 -54C46 -40 38 -42 32 -32C24 -18 12 -24 0 -16C-12 -10 -22 -24 -34 -28C-46 -34 -48 -44 -47 -56C-46 -82 -28 -102 0 -102Z" fill="#ff7fa5"/><circle cx="0" cy="-54" r="17" fill="#2b3086"/><path d="M-30 -70l8-8M-8 -88l11 3M22 -80l6 9M32 -52l-3 10M-32 -46l9 7M8 -30l10-4" stroke="#fff" stroke-width="6" stroke-linecap="round"/>'],
    ['Pizza has no e-mail!', '<path d="M-60 -104C-24 -122 24 -122 60 -104L4 -4C2 0 -2 0 -4 -4Z" fill="#ffcf5a"/><path d="M-64 -100C-26 -122 26 -122 64 -100" stroke="#d98a3d" stroke-width="17" fill="none" stroke-linecap="round"/><circle cx="-20" cy="-78" r="13" fill="#e0483e"/><circle cx="22" cy="-72" r="12" fill="#e0483e"/><circle cx="0" cy="-42" r="11" fill="#e0483e"/>'],
  ];
  const isOdd = (n) => n % 5 === 3;
  const things = new Map(); // number -> { el, odd, hitAt }
  function thing(n) {
    if (!things.has(n)) {
      const el = add('items', 'g', {}), who = ((n % PEOPLE.length) + PEOPLE.length) % PEOPLE.length;
      el.innerHTML = isOdd(n) ? ODD[Math.floor(n / 5) % ODD.length][1] : paper + card(PEOPLE[who], COLORS[((n % 4) + 4) % 4]);
      things.set(n, { el, odd: isOdd(n) ? ODD[Math.floor(n / 5) % ODD.length] : null, who: PEOPLE[who], hitAt: null });
    }
    return things.get(n);
  }

  // ---- hands and face ----
  for (const id of ['handL', 'handR']) $(id).innerHTML = '<circle r="26" fill="url(#gold)"/><path d="M-9 -9V6M0 -12V7M9 -9V6" stroke="#d99a10" stroke-width="4" stroke-linecap="round"/>';
  const LED = '#6fe7ff';
  const FACES = {
    open: `<g class="eyes"><rect x="326" y="246" width="38" height="54" rx="19" fill="${LED}"/><rect x="436" y="246" width="38" height="54" rx="19" fill="${LED}"/></g><path d="M378 312Q400 330 422 312" stroke="${LED}" stroke-width="8" fill="none" stroke-linecap="round"/>`,
    happy: `<path d="M322 286Q345 248 368 286M432 286Q455 248 478 286" stroke="${LED}" stroke-width="12" fill="none" stroke-linecap="round"/><path d="M372 304H428Q424 334 400 334Q376 334 372 304Z" fill="${LED}"/>`,
    odd: `<circle cx="345" cy="270" r="29" fill="none" stroke="${LED}" stroke-width="10"/><circle cx="345" cy="270" r="8" fill="${LED}"/><circle cx="455" cy="270" r="22" fill="none" stroke="${LED}" stroke-width="10"/><circle cx="455" cy="270" r="7" fill="${LED}"/><path d="M384 324Q394 314 402 322T420 320" stroke="${LED}" stroke-width="8" fill="none" stroke-linecap="round"/>`,
    shut: `<path d="M326 276H366M434 276H474" stroke="${LED}" stroke-width="11" stroke-linecap="round"/><path d="M390 316H410" stroke="${LED}" stroke-width="8" stroke-linecap="round"/>`,
    peek: `<path d="M326 276H366" stroke="${LED}" stroke-width="11" stroke-linecap="round"/><g class="eyes"><rect x="438" y="250" width="34" height="46" rx="17" fill="${LED}"/></g><path d="M384 314Q404 326 420 308" stroke="${LED}" stroke-width="8" fill="none" stroke-linecap="round"/>`,
    sad: '<path d="M328 254L362 288M362 254L328 288M438 254L472 288M472 254L438 288" stroke="#ff6b7f" stroke-width="12" stroke-linecap="round"/><path d="M376 330Q400 304 424 330" stroke="#ff6b7f" stroke-width="8" fill="none" stroke-linecap="round"/>',
    win: '<path d="M345 298C312 276 318 246 336 248C342 249 345 256 345 258C345 256 348 249 354 248C372 246 378 276 345 298ZM455 298C422 276 428 246 446 248C452 249 455 256 455 258C455 256 458 249 464 248C482 246 488 276 455 298Z" fill="#ff6b9a"/><path d="M372 306H428Q424 336 400 336Q376 336 372 306Z" fill="#ff6b9a"/>',
  };
  let faceNow = '';
  function face(name) { if (name !== faceNow) { faceNow = name; $('face').innerHTML = FACES[name]; } }

  // ---- state ----
  let mood = 'work', moodAt = 0, turboUntil = 0, faceUntil = 0, shortFace = '', blinkAt = 2;
  let clock = 0.4, rate = 1, stamped = 0, count = 0, shake = 0, squash = 0, bits = [], lookTo = { x: 0, y: 0 };
  const eye = { x: 0, y: 0 };
  const hands = { lx: 262, ly: 505, rx: 538, ry: 505, tilt: 0, y: 0 };

  function speak(text) {
    const b = $('bubble');
    if (b.textContent === text) return;
    b.textContent = text;
    b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
  }
  function spray(x, y, n, power, up) {
    if (still) return;
    for (let i = 0; i < n; i++) bits.push({ x, y, vx: (Math.random() - 0.5) * power, vy: -up * (0.3 + Math.random()), el: add('confetti', 'rect', { x: -6, y: -4, width: 12, height: 8, rx: 2, fill: COLORS[i % 4] }) });
  }
  function hit(n, now) {
    const t = thing(n);
    t.hitAt = now; shake = 1; squash = 1;
    if (t.odd) { $('flash').appendChild(t.el); shortFace = 'odd'; faceUntil = now + 1.1; if (mood === 'work') speak(t.odd[0]); spray(400, 690, 6, 500, 300); return; }
    count++; $('count').textContent = count;
    shortFace = 'happy'; faceUntil = now + 0.6;
    if (mood === 'work' && now > turboUntil) speak(`${t.who[0]} answered!`);
    spray(400, 690, 12, 760, 420);
  }

  function draw(now, dt) {
    if (mood === 'sad' && now - moodAt > 2.4) set(document.activeElement === $('password') ? eyesMood() : 'work');
    const k = still ? 1 : 1 - exp(-dt * 13);
    // the machine waits while a password is typed
    const speed = mood === 'work' ? (now < turboUntil ? 2.6 : 1) : mood === 'win' ? 2.6 : 0;
    rate += (speed - rate) * (still ? 1 : 1 - exp(-dt * 7));
    if (!still) clock += (dt / 1.65) * rate;
    const step = Math.floor(clock), p = clock - step;

    // belt: 45% moving, then the stamp comes down
    const along = step - 1 + smooth(p / 0.45);
    const press = p < 0.46 ? 0 : p < 0.56 ? -14 * smooth((p - 0.46) / 0.1) : p < 0.62 ? -14 + 104 * ((p - 0.56) / 0.06) ** 2 : p < 0.7 ? 90 : 90 * (1 - smooth((p - 0.7) / 0.18));
    if (p >= 0.61 && stamped < step) { stamped = step; hit(step, now); }
    $('press').setAttribute('transform', `translate(0 ${press.toFixed(1)})`);
    for (let n = step - 2; n <= step + 3; n++) thing(n);
    for (const [n, t] of things) {
      if (n < step - 3) { t.el.remove(); things.delete(n); continue; }
      const x = 400 + (along - n) * GAP, age = t.hitAt == null ? -1 : now - t.hitAt;
      const done = n < step || t.hitAt != null;
      if (t.odd) {
        if (!done) t.el.setAttribute('transform', `translate(${x.toFixed(1)} ${TOP})`);
        else if (age < 0 || age > 1.6) t.el.setAttribute('opacity', 0);
        else t.el.setAttribute('transform', `translate(${(400 + 520 * age).toFixed(1)} ${(TOP - 60 - 980 * age + 900 * age * age).toFixed(1)}) rotate(${(age * 620).toFixed(0)}) translate(0 54)`);
        continue;
      }
      let sy = 1;
      if (n === step && press > 26) sy = max(0.2, 1 - (press - 26) / 80); // flattened by the stamp
      else if (age >= 0 && age < 1.2) sy = 1 + 0.42 * exp(-age * 5) * sin(age * 24); // and springs back
      t.el.setAttribute('transform', `translate(${x.toFixed(1)} ${TOP}) scale(${(1 + (1 - sy) * 0.35).toFixed(3)} ${sy.toFixed(3)})`);
      const state = done ? 'lead' : 'raw';
      if (t.state !== state) { t.state = state; t.el.querySelector('.raw').style.display = done ? 'none' : ''; t.el.querySelector('.lead').style.display = done ? '' : 'none'; }
    }
    const way = along * GAP;
    cleats.forEach((c, i) => c.setAttribute('x', (-400 + (((i * 60 + way) % 1440) + 1440) % 1440).toFixed(1)));
    rollers.forEach((r) => r.g.setAttribute('transform', `translate(${r.x} ${TOP + 54}) rotate(${((way / 30) * 57.3 % 360).toFixed(1)})`));
    gears.forEach((g) => g.el.setAttribute('transform', `translate(${g.x} ${g.y}) rotate(${(g.dir * way * 0.12 % 360).toFixed(2)})`));

    // body
    shake *= exp(-dt * 9); squash *= exp(-dt * 7);
    $('stage').setAttribute('transform', `translate(0 ${(9 * shake * sin(now * 70)).toFixed(2)})`);
    const want = { lx: 256 + 5 * sin(now * 2), ly: 505 + 6 * sin(now * 2.4), rx: 544 - 5 * sin(now * 2), ry: 505 + 6 * cos(now * 2.4), tilt: 1.8 * sin(now * 1.7), y: 7 * sin(now * 2.2) };
    if (mood === 'work' && press < 0) Object.assign(want, { lx: 236, ly: 400, rx: 564, ry: 400 });
    if (mood === 'work' && press > 20) Object.assign(want, { lx: 270, ly: 560, rx: 530, ry: 560 });
    if (mood === 'work' && shortFace === 'odd' && now < faceUntil) Object.assign(want, { lx: 205, ly: 392, rx: 595, ry: 392, tilt: 9 });
    if (mood === 'hide') Object.assign(want, { lx: 346, ly: 276, rx: 454, ry: 276, tilt: 0, y: 3 * sin(now * 2) });
    if (mood === 'peek') Object.assign(want, { lx: 346, ly: 276, rx: 528, ry: 322, tilt: 5, y: 3 * sin(now * 2) });
    if (mood === 'sad') Object.assign(want, { lx: 262, ly: 530, rx: 538, ry: 530, tilt: 13 * sin((now - moodAt) * 13) * max(0, 1 - (now - moodAt) / 1.2), y: 10 });
    if (mood === 'win') Object.assign(want, { lx: 205, ly: 215 + 45 * sin(now * 14), rx: 595, ry: 215 - 45 * sin(now * 14), tilt: 8 * sin(now * 9), y: -34 * abs(sin(now * 7)) });
    for (const q in hands) hands[q] += (want[q] - hands[q]) * k;
    const sq = 1 - 0.07 * squash;
    $('robot').setAttribute('transform', `translate(0 ${(hands.y + 12 * squash).toFixed(2)}) translate(400 530) scale(${(2 - sq).toFixed(3)} ${sq.toFixed(3)}) translate(-400 -530)`);
    $('head').setAttribute('transform', `rotate(${hands.tilt.toFixed(2)} 400 376)`);
    $('antenna').setAttribute('transform', `rotate(${(-hands.tilt * 1.6 + 26 * squash * sin(now * 26)).toFixed(2)} 400 192)`);
    $('bulbGlow').setAttribute('opacity', (0.14 + 0.16 * (1 + sin(now * 5)) + 0.4 * squash).toFixed(2));
    for (const [h, sx, x, y, out] of [['L', 296, hands.lx, hands.ly, -1], ['R', 504, hands.rx, hands.ry, 1]]) {
      const far = Math.hypot(x - sx, y - 420), bend = max(12, 105 - far * 0.35);
      $('armBack' + h).setAttribute('d', `M${sx} 420Q${((sx + x) / 2 + out * bend).toFixed(1)} ${((420 + y) / 2 + 18).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`);
      $('hand' + h).setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${mood === 'hide' ? -out * 18 : 0})`);
    }
    const covering = mood === 'hide' || mood === 'peek' || mood === 'win'; // arms in front of the head
    if (covering !== armsFront) { armsFront = covering; for (const id of ['armBackL', 'armBackR']) covering ? $('robot').insertBefore($(id), $('handL')) : $('robot').insertBefore($(id), $('press').nextSibling); }

    // face
    if (mood === 'work') face(now < faceUntil ? shortFace : now > blinkAt && now < blinkAt + 0.13 ? 'shut' : 'open');
    else face({ hide: 'shut', peek: 'peek', sad: 'sad', win: 'win' }[mood]);
    if (now > blinkAt + 0.13) blinkAt = now + 2 + Math.random() * 3;
    eye.x += (lookTo.x - eye.x) * k; eye.y += (lookTo.y - eye.y) * k;
    const eyes = $('face').querySelector('.eyes');
    if (eyes) eyes.setAttribute('transform', `translate(${eye.x.toFixed(1)} ${eye.y.toFixed(1)})`);

    for (const f of bits) { f.vy += 1500 * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.el.setAttribute('transform', `translate(${f.x.toFixed(1)} ${f.y.toFixed(1)}) rotate(${(f.x * 3).toFixed(0)})`); if (f.y > 960) f.el.remove(); }
    bits = bits.filter((f) => f.y <= 960);
  }
  let armsFront = false;

  const WORDS = { hide: 'Eyes closed. Type away!', peek: 'Just a tiny peek...', sad: 'Beep! Wrong password.', win: "Welcome! Let's read replies!" };
  function set(next) {
    if (next === mood && next !== 'sad') return;
    mood = next; moodAt = performance.now() / 1000;
    speak(WORDS[next] || 'Back to work!');
    if (next === 'win') spray(400, 330, 70, 1300, 900);
    if (still) draw(moodAt, 1);
  }
  const eyesMood = () => ($('password').type === 'password' ? 'hide' : 'peek');

  $('robot').addEventListener('click', () => { if (mood === 'work') { turboUntil = performance.now() / 1000 + 5; speak('TURBO MODE!'); } });
  // the eyes follow the mouse, or the text that is being typed
  document.addEventListener('mousemove', (ev) => {
    if (document.activeElement === $('username') && $('username').value) return;
    const r = $('head').getBoundingClientRect();
    const dx = ev.clientX - (r.left + r.width / 2), dy = ev.clientY - (r.top + r.height / 2), d = Math.hypot(dx, dy) || 1;
    lookTo = { x: (dx / d) * 17 * min(1, d / 160), y: (dy / d) * 13 * min(1, d / 160) };
    if (still) draw(performance.now() / 1000, 1);
  });
  $('username').addEventListener('input', () => { lookTo = { x: 6 + min(12, $('username').value.length), y: 9 }; });

  let last = 0;
  function frame(ms) {
    const now = ms / 1000;
    draw(now, min(0.05, now - last)); last = now;
    requestAnimationFrame(frame);
  }
  if (still) { stamped = 1; clock = 1.95; count = 1; $('count').textContent = 1; draw(1, 1); } else requestAnimationFrame(frame);
  return { set, eyesMood };
})();

// ================= The form =================
const say = (text) => { $('loginError').textContent = text; $('loginError').hidden = !text; };
$('password').addEventListener('focus', () => robot.set(robot.eyesMood()));
$('password').addEventListener('input', () => robot.set(robot.eyesMood()));
$('password').addEventListener('blur', () => { if (!$('loginBtn').disabled) robot.set('work'); });
$('showBtn').addEventListener('mousedown', (ev) => ev.preventDefault()); // the cursor stays in the password box
$('showBtn').addEventListener('click', () => {
  const show = $('password').type === 'password';
  $('password').type = show ? 'text' : 'password';
  $('showBtn').textContent = show ? 'Hide' : 'Show';
  $('showBtn').setAttribute('aria-pressed', String(show));
  if (document.activeElement === $('password')) robot.set(robot.eyesMood());
});
$('loginForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const username = $('username').value.trim(), password = $('password').value;
  if (!username || !password) return say('Enter your username and password.');
  say('');
  $('loginBtn').disabled = true;
  try {
    const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      robot.set('win');
      setTimeout(() => window.location.replace('/'), 1000); // one happy jump
      return;
    }
    say(data.error || 'The server did not answer. Try again.');
    $('password').select();
    if (res.status === 401) robot.set('sad');
  } catch (e) { say('No connection to the server. Check your internet and try again.'); }
  $('loginBtn').disabled = false;
});
fetch('/api/auth/status').then((r) => r.json()).then((d) => { if (!d.ready) say('The admin login is not set up yet: add ADMIN_USER and ADMIN_PASSWORD on the server and restart it.'); }).catch(() => {});
