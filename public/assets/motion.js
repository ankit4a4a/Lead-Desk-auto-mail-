/* Decoration only: flying letters behind the dashboard numbers, page entrance, button ripple, confetti. */
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const fit = (cv) => { const d = Math.min(2, devicePixelRatio || 1), w = cv.clientWidth, h = cv.clientHeight; if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = w * d; cv.height = h * d; } const c = cv.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); return [c, w, h]; };

  const route = document.querySelector('.route');
  if (route) {
    const cv = document.createElement('canvas'); cv.setAttribute('aria-hidden', 'true'); route.prepend(cv);
    const make = (i) => ({ x: Math.random(), y: 0.08 + Math.random() * 0.85, s: 0.5 + Math.random() * 0.8, p: Math.random() * 6, color: ['#ffc83d', '#ff5d73', '#5ff0c4', '#ffffff'][i % 4] });
    const letters = Array.from({ length: 14 }, (_, i) => make(i));
    const stars = Array.from({ length: 45 }, () => [Math.random(), Math.random(), Math.random() * 6]);
    let last = performance.now();
    const draw = (now) => {
      requestAnimationFrame(draw);
      const dt = Math.min(50, now - last) / 1000; last = now;
      if (!cv.offsetParent) return; // another page is open
      const [c, w, h] = fit(cv), fast = route.querySelector('.stops.moving') ? 2.6 : 1;
      c.clearRect(0, 0, w, h);
      c.fillStyle = '#fff';
      for (const [x, y, p] of stars) { c.globalAlpha = 0.12 + 0.18 * (1 + Math.sin(now / 700 + p)); c.fillRect(x * w, y * h, 2, 2); }
      for (const l of letters) {
        l.x += dt * 0.035 * l.s * fast; if (l.x > 1.08) l.x = -0.08;
        const wave = Math.sin(now / 900 + l.p), x = l.x * w, y = l.y * h + wave * 14, a = 22 * l.s, b = 15 * l.s;
        c.save(); c.translate(x, y); c.rotate(Math.cos(now / 900 + l.p) * 0.14);
        c.globalAlpha = 0.28; c.strokeStyle = l.color; c.lineWidth = 2; c.setLineDash([3, 5]); c.beginPath(); c.moveTo(-a / 2 - 4, 0); c.lineTo(-a / 2 - 40 * l.s * fast, wave * 4); c.stroke(); c.setLineDash([]);
        c.globalAlpha = 0.38; c.fillStyle = l.color; c.fillRect(-a / 2, -b / 2, a, b);
        c.strokeStyle = '#24135f'; c.beginPath(); c.moveTo(-a / 2, -b / 2); c.lineTo(0, 1); c.lineTo(a / 2, -b / 2); c.stroke();
        c.restore();
      }
      c.globalAlpha = 1;
    };
    requestAnimationFrame(draw);
  }

  let timer;
  const enter = () => {
    document.querySelectorAll('.pg-in').forEach((el) => el.classList.remove('pg-in'));
    const el = document.querySelector('section[data-page]:not([hidden])'); if (!el) return;
    el.classList.add('pg-in'); clearTimeout(timer); timer = setTimeout(() => el.classList.remove('pg-in'), 1500);
  };
  addEventListener('hashchange', () => setTimeout(enter, 0));
  addEventListener('load', () => setTimeout(enter, 250));

  addEventListener('pointerdown', (ev) => {
    const b = ev.target.closest('.btn'); if (!b || b.disabled) return;
    const r = b.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2.2, dot = document.createElement('span');
    dot.className = 'ripple'; dot.style.cssText = `width:${size}px;height:${size}px;left:${ev.clientX - r.left - size / 2}px;top:${ev.clientY - r.top - size / 2}px`;
    b.append(dot); setTimeout(() => dot.remove(), 650);
  });

  function confetti() {
    const cv = document.createElement('canvas'); cv.className = 'confetti'; document.body.append(cv);
    const [c, w, h] = fit(cv), bits = Array.from({ length: 140 }, (_, i) => ({ x: w / 2, y: h * 0.35, vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 12 - 2, color: ['#ffc83d', '#ff5d73', '#6d4aff', '#12b48b'][i % 4], r: Math.random() * 6 }));
    const end = performance.now() + 1800;
    const step = (now) => {
      c.clearRect(0, 0, w, h);
      for (const p of bits) { p.x += p.vx; p.y += p.vy; p.vy += 0.3; p.vx *= 0.99; p.r += 0.15; c.fillStyle = p.color; c.save(); c.translate(p.x, p.y); c.rotate(p.r); c.fillRect(-5, -3, 10, 6); c.restore(); }
      if (now < end) requestAnimationFrame(step); else cv.remove();
    };
    requestAnimationFrame(step);
  }
  // a party when auto mail is switched on or a Gmail account is added
  const auto = document.getElementById('autoMail'), toast = document.getElementById('toast');
  let wanted = 0;
  if (auto) auto.addEventListener('change', () => { wanted = auto.checked ? Date.now() : 0; });
  if (toast) new MutationObserver(() => { const t = toast.textContent; if (/account added/i.test(t) || (wanted && Date.now() - wanted < 30000 && t)) { wanted = 0; confetti(); } }).observe(toast, { childList: true, characterData: true, subtree: true });
})();
