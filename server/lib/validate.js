// Strict input validation — everything that reaches a command or config file passes through here.
const DOMAIN_RE = /^(?=.{4,253}$)(?!-)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;
const NAME_RE = /^[a-z][a-z0-9_]{0,31}$/;          // db names / db users
const PHP_RE = /^[5-8]\.[0-9]$/;
const EMAIL_RE = /^[^\s@'"`;\\]+@[^\s@'"`;\\]+\.[a-z]{2,}$/i;
const WP_USER_RE = /^[A-Za-z0-9_.@-]{3,60}$/;

class BadInput extends Error { constructor(m) { super(m); this.status = 400; } }

function domain(d) {
  d = String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  if (!DOMAIN_RE.test(d)) throw new BadInput('Invalid domain name');
  return d;
}
function name(n, label = 'name') {
  n = String(n || '').trim().toLowerCase();
  if (!NAME_RE.test(n)) throw new BadInput(`Invalid ${label}: use a-z, 0-9, _ (max 32, start with a letter)`);
  return n;
}
function php(v) { v = String(v || ''); if (!PHP_RE.test(v)) throw new BadInput('Invalid PHP version'); return v; }
function email(e) { e = String(e || '').trim(); if (!EMAIL_RE.test(e)) throw new BadInput('Invalid email'); return e; }
function wpUser(u) { u = String(u || '').trim(); if (!WP_USER_RE.test(u)) throw new BadInput('Invalid admin username'); return u; }
function password(p, min = 8) {
  p = String(p || '');
  if (p.length < min || p.length > 128) throw new BadInput(`Password must be ${min}-128 characters`);
  if (/[\x00-\x1f]/.test(p)) throw new BadInput('Password contains invalid characters');
  return p;
}
function text(t, max = 120) { return String(t || '').replace(/[\x00-\x1f]/g, '').slice(0, max); }
function backupFile(f) {
  f = String(f || '');
  if (!/^[a-z0-9.-]+_\d{8}-\d{6}\.tar\.gz$/.test(f)) throw new BadInput('Invalid backup file');
  return f;
}

// Linux user for a domain, e.g. example.com -> s_examplecom (max 32 chars, unique-ish)
function siteUser(d) {
  const base = 's_' + d.replace(/[^a-z0-9]/g, '');
  if (base.length <= 28) return base;
  const h = require('crypto').createHash('md5').update(d).digest('hex').slice(0, 5);
  return base.slice(0, 26) + h;
}
// DB-safe prefix for a domain, e.g. example.com -> examplecom
const dbPrefix = d => d.replace(/[^a-z0-9]/g, '').slice(0, 12);

module.exports = { domain, name, php, email, wpUser, password, text, backupFile, siteUser, dbPrefix, BadInput };
