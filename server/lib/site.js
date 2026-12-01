// Builds a domain's Nginx vhost from the panel store (single source of truth), including the
// cPanel-style per-domain tools: redirects, aliases, directory privacy, indexes, error pages,
// optimize (gzip), hotlink protection, flood protection and ModSecurity.
// Every user-supplied value is validated here before it can reach an Nginx config file.
const fs = require('fs');
const path = require('path');
const sys = require('./system');
const store = require('./store');

const HTPASS_DIR = '/etc/nginx/hostpanel-htpasswd';
const LIMITS_CONF = '/etc/nginx/conf.d/0-hp-limits.conf';
const MODSEC_MAIN = '/etc/nginx/modsec/main.conf';
const MODSEC_SO = ['/usr/lib/nginx/modules/ngx_http_modsecurity_module.so', '/usr/share/nginx/modules/ngx_http_modsecurity_module.so'];

function bad(m) { const e = new Error(m); e.status = 400; return e; }

// ---------- validators (no ; { } quotes whitespace $ or backslashes can get through) ----------
const PATH_RE = /^\/[A-Za-z0-9._~%\/-]{0,200}$/;
const URL_RE = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~!&'()*+,=:@%\/?#-]*)?$/;
const EXT_RE = /^[a-z0-9]{1,8}$/;
const checkPath = (p, label = 'path') => { p = String(p || '').trim(); if (!PATH_RE.test(p) || p.includes('..')) throw bad(`Invalid ${label} — must start with / and use only letters, numbers, . _ - ~ %`); return p; };
const checkUrl = u => { u = String(u || '').trim(); if (!URL_RE.test(u) || /['()]/.test(u)) throw bad('Invalid URL — use https://example.com/page'); return u; };
const zoneName = d => 'hp_' + d.replace(/[^a-z0-9]/g, '_').slice(0, 40);

const modsecAvailable = () => MODSEC_SO.some(f => fs.existsSync(f)) && fs.existsSync(MODSEC_MAIN);
const web = rec => rec.web || {};

// Location block for a protected / indexed folder. PHP handling is nested so .php files
// inside the folder still get the auth check (a sibling regex location would bypass it).
function folderLocation(rec, p, { auth, autoindex }) {
  const loc = p.endsWith('/') ? p : p + '/';
  const lines = [];
  if (auth) lines.push(`auth_basic "Restricted";`, `auth_basic_user_file ${auth};`);
  if (autoindex) lines.push('autoindex on;', 'autoindex_exact_size off;', 'autoindex_localtime on;');
  const isPhp = (rec.type || 'php') === 'php';
  return `
    location ^~ ${loc} {
        ${lines.join('\n        ')}
        ${isPhp ? `try_files $uri $uri/ /index.php?$args;
        location ~ \\.php$ {${sys.phpHandler(rec.domain)}
        }` : 'try_files $uri $uri/ =404;'}
    }`;
}

function buildExtras(rec) {
  const w = web(rec);
  let server = '', locs = '';

  // Optimize website (gzip)
  if (w.gzip) server += `
    gzip on;
    gzip_vary on;
    gzip_comp_level 5;
    gzip_min_length 256;
    gzip_proxied any;
    gzip_types text/plain text/css text/xml application/json application/javascript application/xml application/rss+xml image/svg+xml font/ttf font/otf;`;

  // Flood ("leech") protection: per-IP request rate limit
  if (w.rateLimit?.enabled) server += `
    limit_req zone=${zoneName(rec.domain)} burst=${Number(w.rateLimit.burst) || 20} nodelay;
    limit_req_status 429;`;

  // Malware scanner: answer SEO-spam URLs (e.g. ?tname=…) with 410 Gone before PHP runs
  for (const arg of w.blockArgs || []) if (/^[A-Za-z0-9_]{1,40}$/.test(arg)) server += `\n    if ($arg_${arg}) { return 410; }`;

  // Custom error pages
  for (const [code, p] of Object.entries(w.errorPages || {})) {
    if (/^(400|401|403|404|500|502|503)$/.test(code) && PATH_RE.test(p)) server += `\n    error_page ${code} ${p};`;
  }

  // ModSecurity WAF
  if (w.modsec && modsecAvailable()) server += `
    modsecurity on;
    modsecurity_rules_file ${MODSEC_MAIN};`;

  // Redirects (path based)
  for (const r of w.redirects || []) {
    if (!PATH_RE.test(r.from) || !URL_RE.test(r.to)) continue;
    const code = r.code === 302 ? 302 : 301;
    locs += r.wildcard
      ? `\n    location ^~ ${r.from} { return ${code} ${r.to}; }`
      : `\n    location = ${r.from} { return ${code} ${r.to}; }`;
  }

  // cPanel-style: yourdomain.com/webmail opens Roundcube (unless the site has its own /webmail redirect)
  if (!(w.redirects || []).some(r => /^\/webmail\/?$/.test(r.from))) {
    const st = store.get().settings, mh = st.mailHost;
    const target = mh && sys.hasCert(mh) ? `https://${mh}/`
      : `https://${st.panelHost || process.env.SERVER_IP}:${process.env.PANEL_PORT}/webmail/`;
    locs += `\n    location = /webmail { return 302 ${target}; }\n    location = /webmail/ { return 302 ${target}; }`;
  }

  // Hotlink protection (before the static-files location so it wins)
  if (w.hotlink?.enabled) {
    const exts = (w.hotlink.exts || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'mp4', 'mp3']).filter(e => EXT_RE.test(e));
    const allow = (w.hotlink.allow || []).filter(d => /^[a-z0-9.*-]+$/.test(d));
    locs += `
    location ~* \\.(${exts.join('|')})$ {
        valid_referers none blocked server_names *.${rec.domain} ${allow.join(' ')};
        if ($invalid_referer) { return 403; }
        expires 30d;
        access_log off;
    }`;
  }

  // Directory privacy + indexes (merged per folder)
  const folders = {};
  for (const pr of w.privacy || []) if (PATH_RE.test(pr.path) && pr.users?.length) (folders[pr.path] ||= {}).auth = path.join(HTPASS_DIR, `${rec.domain}--${pr.id}`);
  for (const ix of w.indexes || []) if (PATH_RE.test(ix)) (folders[ix] ||= {}).autoindex = true;
  for (const [p, opt] of Object.entries(folders)) locs += folderLocation(rec, p, opt);

  return { server, locs };
}

function siteOpts(rec) {
  const w = web(rec);
  const { server, locs } = buildExtras(rec);
  return {
    ssl: sys.hasCert(rec.domain),
    www: rec.www !== false,
    aliases: (w.aliases || []).flatMap(a => [a, `www.${a}`]),
    type: rec.type || 'php',
    port: rec.node?.port,
    staticDir: rec.staticDir || '',
    extraServer: server,
    extraLocations: locs,
    redirectAll: w.redirectAll && URL_RE.test(w.redirectAll.to) ? w.redirectAll : null,
  };
}

// htpasswd files for directory privacy (bcrypt-free: SHA-512 crypt, supported by nginx on glibc)
function writeHtpasswd(rec) {
  fs.mkdirSync(HTPASS_DIR, { recursive: true, mode: 0o750 });
  const keep = new Set();
  for (const pr of web(rec).privacy || []) {
    const f = path.join(HTPASS_DIR, `${rec.domain}--${pr.id}`);
    keep.add(path.basename(f));
    fs.writeFileSync(f, pr.users.map(u => `${u.user}:${u.hash}`).join('\n') + '\n', { mode: 0o640 });
    try { require('child_process').execFileSync('chown', ['root:www-data', f]); } catch {}
  }
  for (const f of fs.existsSync(HTPASS_DIR) ? fs.readdirSync(HTPASS_DIR) : []) {
    if (f.startsWith(rec.domain + '--') && !keep.has(f)) fs.unlinkSync(path.join(HTPASS_DIR, f));
  }
}

// Shared http-level config: one limit_req zone per domain that uses flood protection
function writeLimitZones() {
  const zones = Object.values(store.get().domains).filter(d => web(d).rateLimit?.enabled)
    .map(d => `limit_req_zone $binary_remote_addr zone=${zoneName(d.domain)}:10m rate=${Math.min(1000, Math.max(1, Number(web(d).rateLimit.rps) || 10))}r/s;`);
  fs.writeFileSync(LIMITS_CONF, zones.join('\n') + '\n');
}

async function rebuildVhost(domain) {
  const rec = store.get().domains[domain];
  if (!rec) throw new Error(`Domain ${domain} not found`);
  writeHtpasswd(rec);
  writeLimitZones();
  await sys.writeVhost(domain, siteOpts(rec));
}

// Hostnames a certificate should cover for this domain
const certNames = rec => [rec.domain, ...(rec.www !== false ? [`www.${rec.domain}`] : []), ...(web(rec).aliases || []).flatMap(a => [a, `www.${a}`])];

// Is this domain a subdomain of another domain hosted here? Returns the parent or null.
function parentDomain(domain) {
  const all = Object.keys(store.get().domains).concat(Object.keys(store.get().dns || {}));
  return all.filter(p => p !== domain && domain.endsWith('.' + p)).sort((a, b) => b.length - a.length)[0] || null;
}

module.exports = { rebuildVhost, siteOpts, certNames, parentDomain, checkPath, checkUrl, modsecAvailable, MODSEC_MAIN, PATH_RE, URL_RE };
