const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');

const router = express.Router();
const COOKIE = 'hp_session';
const TTL = 12 * 3600;

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' } });

router.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  const ok = username === process.env.ADMIN_USER &&
    typeof password === 'string' && await bcrypt.compare(password, process.env.ADMIN_HASH || '');
  if (!ok) return res.status(401).json({ error: 'Invalid username or password' });

  // Two-factor authentication (TOTP or a one-time recovery code)
  const store = require('../lib/store');
  const t = store.get().settings.totp;
  if (t?.enabled) {
    const code = String(req.body.code || '').trim();
    if (!code) return res.status(401).json({ need2fa: true, error: 'Enter the 6-digit code from your authenticator app' });
    const c = require('../lib/totp').verify(t.secret, code, t.lastCounter);
    if (c >= 0) store.update(s => { s.settings.totp.lastCounter = c; });
    else {
      const h = require('crypto').createHash('sha256').update(code.toLowerCase()).digest('hex');
      if (!(t.recovery || []).includes(h)) return res.status(401).json({ need2fa: true, error: 'Wrong code' });
      store.update(s => { s.settings.totp.recovery = s.settings.totp.recovery.filter(x => x !== h); });
    }
  }
  const token = jwt.sign({ u: username }, process.env.JWT_SECRET, { expiresIn: TTL });
  res.cookie(COOKIE, token, { httpOnly: true, secure: true, sameSite: 'strict', maxAge: TTL * 1000, path: '/' });
  res.json({ user: username });
});

router.post('/logout', (req, res) => { res.clearCookie(COOKIE, { path: '/' }); res.json({ ok: true }); });

function verify(req) {
  try { return jwt.verify(req.cookies[COOKIE], process.env.JWT_SECRET); } catch { return null; }
}

router.get('/me', (req, res) => {
  const s = verify(req);
  if (!s) return res.status(401).json({ error: 'Not logged in' });
  res.json({ user: s.u, serverIp: process.env.SERVER_IP, panelPort: process.env.PANEL_PORT });
});

// Change admin password: rewrites ADMIN_HASH in .env
router.post('/password', async (req, res) => {
  const s = verify(req);
  if (!s) return res.status(401).json({ error: 'Not logged in' });
  const { current, next } = req.body || {};
  if (!(await bcrypt.compare(String(current || ''), process.env.ADMIN_HASH))) return res.status(400).json({ error: 'Current password is wrong' });
  if (typeof next !== 'string' || next.length < 10) return res.status(400).json({ error: 'New password must be at least 10 characters' });
  const fs = require('fs'); const path = require('path');
  const envFile = path.join(__dirname, '..', '.env');
  const hash = await bcrypt.hash(next, 12);
  const env = fs.readFileSync(envFile, 'utf8').replace(/^ADMIN_HASH=.*$/m, `ADMIN_HASH=${hash}`);
  fs.writeFileSync(envFile, env, { mode: 0o600 });
  process.env.ADMIN_HASH = hash;
  res.json({ ok: true });
});

// API tokens: "Authorization: Bearer hp_<id>_<secret>" (managed in Security → API Tokens)
function tokenAuth(req) {
  const m = /^Bearer (hp_[0-9a-f]{8}_[0-9a-f]{48})$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const store = require('../lib/store');
  const hash = require('crypto').createHash('sha256').update(m[1]).digest('hex');
  const tok = (store.get().settings.apiTokens || []).find(t => t.hash === hash);
  if (!tok) return null;
  if (!tok.lastUsed || Date.now() - new Date(tok.lastUsed) > 60000) store.update(s => { const x = s.settings.apiTokens.find(t => t.id === tok.id); if (x) x.lastUsed = new Date().toISOString(); });
  return tok;
}

function requireAuth(req, res, next) {
  const s = verify(req);
  if (s) { req.user = s.u; return next(); }
  const tok = tokenAuth(req);
  if (tok) {
    // tokens cannot manage 2FA or other tokens
    if (/^\/security\/(2fa|tokens)/.test(req.path)) return res.status(403).json({ error: 'Not allowed with an API token' });
    req.user = `token:${tok.name}`;
    return next();
  }
  return res.status(401).json({ error: 'Not logged in' });
}

module.exports = { router, requireAuth };
