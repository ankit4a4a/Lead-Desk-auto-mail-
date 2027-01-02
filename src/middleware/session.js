const auth = require("../services/auth");
const storage = require("../db");
const config = require("../config");

const cookieOptions = (req) => ({ httpOnly: true, sameSite: "lax", secure: req.secure, path: "/" });
const setSession = async (req, res, user) => res.cookie(auth.COOKIE, await auth.issueToken(user), { ...cookieOptions(req), maxAge: auth.SESSION_MS });
const clearSession = (req, res) => res.clearCookie(auth.COOKIE, cookieOptions(req));

/** Fills req.user when the visitor is logged in. */
async function session(req, res, next) {
  if (config.loginOff) {
    // only this computer, and only under its own name (a foreign website cannot point its address here)
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.get("host") || "")) return res.status(403).send("Open the tool with http://localhost");
    req.user = auth.adminUser();
    return next();
  }
  try {
    const s = await auth.readToken(req.cookies && req.cookies[auth.COOKIE]);
    if (s) {
      req.user = s.user;
      if (s.renew) await setSession(req, res, s.user);
    }
    next();
  } catch (err) {
    console.error("Login could not be checked:", storage.safeMessage(err));
    if (req.path.startsWith("/api/")) return res.status(503).json({ error: "The database cannot be reached right now. Try again in a moment." });
    next(); // pages: the login page is shown
  }
}

const requireLogin = (req, res, next) => (req.user ? next() : res.status(401).json({ error: "Please log in again." }));
const requireAdmin = (req, res, next) => (req.user && req.user.role === "admin" ? next() : res.status(403).json({ error: "Only the admin can do this." }));

/** Another website must not be able to press buttons in the name of a logged-in user. */
function sameSiteOnly(req, res, next) {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("sec-fetch-site") === "cross-site") return res.status(403).json({ error: "Request from another website was blocked." });
  next();
}

function securityHeaders(req, res, next) {
  res.set({
    "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin",
    // text of other people is shown in the page: even if something slipped through, no foreign script can run
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  });
  if (req.secure) res.set("Strict-Transport-Security", "max-age=15552000");
  next();
}

module.exports = { session, setSession, clearSession, requireLogin, requireAdmin, sameSiteOnly, securityHeaders };
