require("dotenv").config();
const env = (k, d = "") => String(process.env[k] ?? d).trim();
const bare = (u) => u.replace(/\/+$/, "");
const LOCAL = /^https?:\/\/(localhost|127\.|\[::1\])/i;
// a hosting service (Render, Railway, Heroku, Fly, Google Cloud, Azure ...), not somebody's own computer
const hosted = ["RENDER", "DYNO", "FLY_APP_NAME", "K_SERVICE", "WEBSITE_SITE_NAME", "KOYEB_APP_NAME"].some((k) => env(k)) || Object.keys(process.env).some((k) => k.startsWith("RAILWAY_"));
// PUBLIC_URL=http://localhost:5000 is often copied from the computer to the server: there it means nothing
const own = hosted && LOCAL.test(env("PUBLIC_URL")) ? "" : env("PUBLIC_URL");
const withHttps = (u) => (u && !/^https?:\/\//i.test(u) ? `https://${u}` : u);
module.exports = {
  hosted,
  port: Number(env("PORT")) || 5000,
  mongoUri: env("MONGODB_URI"),
  mongoDb: env("MONGODB_DB", "lead_desk") || "lead_desk",
  timezone: env("APP_TIMEZONE", "Asia/Kolkata") || "Asia/Kolkata",
  // address of this tool: Render and Railway give it by themselves
  publicUrl: bare(withHttps(own) || env("RENDER_EXTERNAL_URL") || withHttps(env("RAILWAY_PUBLIC_DOMAIN")) || `http://localhost:${Number(env("PORT")) || 5000}`),
  google: {
    id: env("GOOGLE_CLIENT_ID"), secret: env("GOOGLE_CLIENT_SECRET"),
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: env("GOOGLE_TOKEN_URL", "https://oauth2.googleapis.com/token"), api: bare(env("GMAIL_API_URL", "https://gmail.googleapis.com/gmail/v1/users/me")),
  },
  // WhatsApp is hidden for now. WHATSAPP=on brings every page, button and the sending back.
  wa: {
    on: env("WHATSAPP", "off").toLowerCase() === "on",
    token: env("WA_TOKEN"), phoneId: env("WA_PHONE_NUMBER_ID"), verify: env("WA_VERIFY_TOKEN"), appSecret: env("WA_APP_SECRET"),
    api: bare(env("WA_API_URL", `https://graph.facebook.com/${env("WA_API_VERSION", "v25.0") || "v25.0"}`)),
  },
  mxCheck: env("MX_CHECK", "on").toLowerCase() !== "off",
  worker: env("WORKER", "on").toLowerCase() !== "off",
};
module.exports.isLocal = LOCAL.test(module.exports.publicUrl);

// Without a login the tool answers only on this computer (127.0.0.1). On a server the login is always on:
// otherwise anybody with the address could read the leads and write from the Gmail account.
module.exports.loginOff = module.exports.isLocal && !hosted && env("LOGIN", "off").toLowerCase() !== "on";
