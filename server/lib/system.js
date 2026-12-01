// Server-level operations: Linux users, PHP-FPM pools, Nginx vhosts, MySQL, SSL.
const fs = require('fs');
const path = require('path');
const { run } = require('./exec');

const WWW = '/var/www';
const SITES_DIR = '/etc/nginx/hostpanel-sites';
const ACME_ROOT = '/var/www/letsencrypt';
const BACKUP_DIR = '/var/backups/hostpanel';

// Only add IPv6 listeners when the kernel has IPv6 (some VPSes disable it)
const V6 = fs.existsSync('/proc/net/if_inet6');
const l6 = port => (V6 ? `\n    listen [::]:${port};` : '');
const l6ssl = () => (V6 ? '\n    listen [::]:443 ssl http2;' : '');

const siteRoot = d => path.join(WWW, d);
const docRoot = d => path.join(WWW, d, 'public_html');
const fpmSock = d => `/run/php/hp-${d}.sock`;
const poolFile = (v, d) => `/etc/php/${v}/fpm/pool.d/hp-${d}.conf`;
const certDir = d => `/etc/letsencrypt/live/${d}`;
const hasCert = d => fs.existsSync(path.join(certDir(d), 'fullchain.pem'));

// ---------- PHP ----------
function installedPhp() {
  try {
    return fs.readdirSync('/etc/php')
      .filter(v => /^\d\.\d$/.test(v) && fs.existsSync(`/etc/php/${v}/fpm`))
      .sort((a, b) => parseFloat(b) - parseFloat(a));
  } catch { return []; }
}

async function reloadFpm(v) { await run('systemctl', ['reload-or-restart', `php${v}-fpm`]); }

async function writePool(d, user, v) {
  // remove the pool from every other version first
  for (const other of installedPhp()) {
    const f = poolFile(other, d);
    if (other !== v && fs.existsSync(f)) { fs.unlinkSync(f); await reloadFpm(other); }
  }
  const conf = `[hp-${d}]
user = ${user}
group = ${user}
listen = ${fpmSock(d)}
listen.owner = www-data
listen.group = www-data
listen.mode = 0660
pm = ondemand
pm.max_children = 10
pm.process_idle_timeout = 30s
pm.max_requests = 500
php_admin_value[open_basedir] = ${siteRoot(d)}/:/tmp/:/usr/share/php/
php_admin_value[upload_tmp_dir] = ${siteRoot(d)}/tmp
php_admin_value[session.save_path] = ${siteRoot(d)}/tmp
php_admin_value[disable_functions] = exec,passthru,shell_exec,system,proc_open,popen
`;
  fs.writeFileSync(poolFile(v, d), conf);
  await reloadFpm(v);
}

async function removePool(d) {
  for (const v of installedPhp()) {
    const f = poolFile(v, d);
    if (fs.existsSync(f)) { fs.unlinkSync(f); await reloadFpm(v); }
  }
}

// ---------- Nginx ----------
// type: 'php' (default) | 'node' (reverse proxy to 127.0.0.1:port) | 'static' (SPA, e.g. React build)
// extraServer / extraLocations come from lib/site.js (validated per-domain settings)
const phpHandler = d => `
        try_files $uri =404;
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
        fastcgi_pass unix:${fpmSock(d)};
        fastcgi_read_timeout 3600;`;

function vhost(d, { ssl, www = true, aliases = [], type = 'php', port, staticDir = '', extraServer = '', extraLocations = '', redirectAll = null } = {}) {
  const names = [d, ...(www ? [`www.${d}`] : []), ...aliases].join(' ');
  const common = `
    access_log /var/log/nginx/${d}.access.log;
    error_log  /var/log/nginx/${d}.error.log;${extraServer}
    location ^~ /.well-known/acme-challenge/ { root ${ACME_ROOT}; }
    location ~ /\\.(?!well-known) { deny all; }${extraLocations}
`;
  let body;
  if (redirectAll) {
    body = `
    root ${docRoot(d)};` + common + `
    location / { return ${redirectAll.code} ${redirectAll.to}${redirectAll.keepPath ? '$request_uri' : ''}; }
`;
  } else if (type === 'node' || type === 'app') {
    body = common + `
    location / {
        proxy_pass http://127.0.0.1:${Number(port)};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
`;
  } else if (type === 'static') {
    const root = path.join(siteRoot(d), (staticDir || 'public_html').replace(/\.\./g, ''));
    body = `
    root ${root};
    index index.html;` + common + `
    location / { try_files $uri $uri/ /index.html; }
    location ~* \\.(jpg|jpeg|png|gif|webp|svg|ico|css|js|woff2?)$ { expires 30d; access_log off; }
`;
  } else {
    body = `
    root ${docRoot(d)};
    index index.php index.html index.htm;` + common + `
    location / { try_files $uri $uri/ /index.php?$args; }
    location ~ \\.php$ {${phpHandler(d)}
    }
    location = /xmlrpc.php { deny all; }
    location ~* \\.(jpg|jpeg|png|gif|webp|svg|ico|css|js|woff2?)$ { expires 30d; access_log off; }
`;
  }
  if (!ssl) return `server {\n    listen 80;${l6(80)}\n    server_name ${names};${body}}\n`;
  return `server {
    listen 80;${l6(80)}
    server_name ${names};
    location ^~ /.well-known/acme-challenge/ { root ${ACME_ROOT}; }
    location / { return 301 https://$host$request_uri; }
}
server {
    listen 443 ssl http2;${l6ssl()}
    server_name ${names};
    ssl_certificate     ${certDir(d)}/fullchain.pem;
    ssl_certificate_key ${certDir(d)}/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    add_header Strict-Transport-Security "max-age=31536000" always;${body}}
`;
}

async function reloadNginx() {
  await run('nginx', ['-t']);
  await run('systemctl', ['reload', 'nginx']);
}

async function writeVhost(d, opts) {
  const file = path.join(SITES_DIR, `${d}.conf`);
  const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  fs.writeFileSync(file, vhost(d, opts));
  try { await reloadNginx(); }
  catch (e) {                         // roll back a broken config
    if (prev) fs.writeFileSync(file, prev); else fs.unlinkSync(file);
    await reloadNginx().catch(() => {});
    throw e;
  }
}

async function removeVhost(d) {
  const file = path.join(SITES_DIR, `${d}.conf`);
  if (fs.existsSync(file)) { fs.unlinkSync(file); await reloadNginx(); }
}

// ---------- Linux users ----------
async function userExists(u) { try { await run('id', ['-u', u]); return true; } catch { return false; } }

async function createSiteUser(d, user) {
  if (!(await userExists(user))) {
    await run('useradd', ['--system', '--home-dir', siteRoot(d), '--no-create-home', '--shell', '/usr/sbin/nologin', user]);
  }
  for (const dir of [siteRoot(d), docRoot(d), path.join(siteRoot(d), 'tmp')]) fs.mkdirSync(dir, { recursive: true });
  await fixPerms(d, user);
}

async function fixPerms(d, user) {
  // owner = site user, group = www-data (so nginx can read), setgid so new files keep the group
  await run('chown', ['-R', `${user}:www-data`, siteRoot(d)]);
  await run('chmod', ['750', siteRoot(d)]);
  // skip node_modules/.git: npm needs exec bits on .bin scripts
  const prune = ['(', '-name', 'node_modules', '-o', '-name', '.git', ')', '-prune', '-o'];
  await run('find', [siteRoot(d), ...prune, '-type', 'd', '-exec', 'chmod', '2750', '{}', '+']);
  await run('find', [siteRoot(d), ...prune, '-type', 'f', '-exec', 'chmod', '640', '{}', '+']);
  await run('chmod', ['1770', path.join(siteRoot(d), 'tmp')]).catch(() => {});
}

async function deleteSiteUser(user) {
  if (await userExists(user)) await run('userdel', [user]).catch(() => {});
}

// ---------- MySQL (root via unix socket) ----------
// Only validated identifiers and generated/validated passwords reach these strings.
const sqlStr = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const mysql = sql => run('mysql', ['--batch', '--skip-column-names', '-e', sql]);

async function createDb(db, user, pass) {
  await mysql(`CREATE DATABASE IF NOT EXISTS \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`);
  if (user) {
    await mysql(`CREATE USER IF NOT EXISTS ${sqlStr(user)}@'localhost' IDENTIFIED BY ${sqlStr(pass)};`);
    await mysql(`ALTER USER ${sqlStr(user)}@'localhost' IDENTIFIED BY ${sqlStr(pass)};`);
    await mysql(`GRANT ALL PRIVILEGES ON \`${db}\`.* TO ${sqlStr(user)}@'localhost'; FLUSH PRIVILEGES;`);
  }
}
async function dropDb(db, user) {
  await mysql(`DROP DATABASE IF EXISTS \`${db}\`;`);
  if (user) await mysql(`DROP USER IF EXISTS ${sqlStr(user)}@'localhost'; FLUSH PRIVILEGES;`);
}
async function listDbs() {
  const out = await mysql(`SELECT s.schema_name, COALESCE(SUM(t.data_length+t.index_length),0)
    FROM information_schema.schemata s LEFT JOIN information_schema.tables t ON t.table_schema=s.schema_name
    WHERE s.schema_name NOT IN ('mysql','information_schema','performance_schema','sys')
    GROUP BY s.schema_name ORDER BY s.schema_name;`);
  return out.trim().split('\n').filter(Boolean).map(l => { const [name, size] = l.split('\t'); return { name, size: Number(size) }; });
}
async function setDbUserPassword(user, pass) {
  await mysql(`ALTER USER ${sqlStr(user)}@'localhost' IDENTIFIED BY ${sqlStr(pass)}; FLUSH PRIVILEGES;`);
}

// ---------- SSL (Let's Encrypt, webroot) ----------
async function issueCert(names, email, log = () => {}) {
  const args = ['certonly', '--webroot', '-w', ACME_ROOT, '--non-interactive', '--agree-tos',
    '--keep-until-expiring', '--expand', '--cert-name', names[0]];
  if (email) args.push('-m', email); else args.push('--register-unsafely-without-email');
  names.forEach(n => args.push('-d', n));
  log(`certbot ${args.join(' ')}`);
  const out = await run('certbot', args, { timeout: 180000 });
  out.split('\n').filter(Boolean).forEach(log);
}

function certInfo(d) {
  if (!hasCert(d)) return null;
  try {
    const { X509Certificate } = require('crypto');
    const c = new X509Certificate(fs.readFileSync(path.join(certDir(d), 'fullchain.pem')));
    return { issuer: c.issuer.split('\n').find(l => l.startsWith('O=') || l.startsWith('CN=')) || c.issuer, validTo: c.validTo, names: c.subjectAltName };
  } catch { return { issuer: 'unknown', validTo: null }; }
}

module.exports = {
  WWW, BACKUP_DIR, ACME_ROOT, siteRoot, docRoot, hasCert, certInfo, certDir,
  installedPhp, writePool, removePool, reloadFpm,
  writeVhost, removeVhost, reloadNginx, phpHandler, fpmSock,
  createSiteUser, deleteSiteUser, fixPerms,
  mysql, createDb, dropDb, listDbs, setDbUserPassword,
  issueCert,
};
