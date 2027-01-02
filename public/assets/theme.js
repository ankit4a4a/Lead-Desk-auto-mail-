// Runs before the page is drawn, so the chosen colours are there from the start.
try { const t = localStorage.getItem('theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* follows the system */ }
