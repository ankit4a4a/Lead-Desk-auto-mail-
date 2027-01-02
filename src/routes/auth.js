const express = require("express");
const auth = require("../services/auth");
const storage = require("../db");
const { setSession, clearSession } = require("../middleware/session");

const router = express.Router();

router.get("/status", (req, res) => res.json({ ready: auth.adminReady(), loggedIn: Boolean(req.user) }));

router.post("/login", async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password || password.length > 200) {
    return res.status(400).json({ error: "Enter your username and password." });
  }
  const wait = auth.waitMs(req.ip, username);
  if (wait) return res.status(429).set("Retry-After", String(Math.ceil(wait / 1000))).json({ error: `Too many wrong tries. Wait ${Math.ceil(wait / 60000)} minute(s), then try again.` });
  auth.countTry(req.ip, username);
  try {
    const user = await auth.login(username, password);
    if (!user) return res.status(401).json({ error: "Username or password is wrong." });
    auth.clearTries(req.ip, username);
    if (user.disabled) return res.status(403).json({ error: "This account is switched off. Ask the admin to switch it on." });
    await setSession(req, res, user);
    res.json({ user: { username: user.username, name: user.name, role: user.role } });
  } catch (err) {
    auth.clearTries(req.ip, username); // not a wrong password
    console.error("Login failed:", storage.safeMessage(err));
    res.status(503).json({ error: "The user list cannot be read: the database is not reachable. Try again in a moment." });
  }
});

router.post("/logout", (req, res) => { clearSession(req, res); res.json({ success: true }); });

router.get("/me", (req, res) => {
  if (!req.user) return res.status(401).json({ error: "Please log in." });
  const { username, name, role } = req.user;
  res.json({ user: { username, name, role }, loginOff: require("../config").loginOff, whatsapp: require("../config").wa.on });
});

module.exports = router;
