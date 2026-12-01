// MySQL/MariaDB databases + users. phpMyAdmin is served by Nginx at /phpmyadmin/.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const v = require('../lib/validate');
const sys = require('../lib/system');
const store = require('../lib/store');
const a = require('../lib/wrap');

const router = express.Router();
const genPass = () => crypto.randomBytes(18).toString('base64').replace(/[+/=]/g, '').slice(0, 20);

router.get('/', a(async (req, res) => {
  const live = await sys.listDbs();
  const meta = store.get().databases;
  res.json({
    databases: live.map(d => ({ ...d, user: meta[d.name]?.user || null, domain: meta[d.name]?.domain || null })),
    phpmyadmin: '/phpmyadmin/',
  });
}));

router.post('/', a(async (req, res) => {
  const db = v.name(req.body.name, 'database name');
  const user = req.body.user ? v.name(req.body.user, 'username') : db;
  const pass = req.body.password ? v.password(req.body.password) : genPass();
  const domain = req.body.domain ? v.domain(req.body.domain) : null;
  await sys.createDb(db, user, pass);
  store.update(s => { s.databases[db] = { name: db, user, domain, created: new Date().toISOString() }; });
  if (hosts().length) await syncRemote().catch(e => console.error('remote mysql', e.message));
  res.json({ ok: true, name: db, user, password: pass, host: 'localhost' });
}));

router.post('/:name/password', a(async (req, res) => {
  const db = v.name(req.params.name, 'database name');
  const meta = store.get().databases[db];
  if (!meta?.user) return res.status(404).json({ error: 'No panel-managed user for this database' });
  const pass = req.body.password ? v.password(req.body.password) : genPass();
  await sys.setDbUserPassword(meta.user, pass);
  if (hosts().length) await syncRemote().catch(e => console.error('remote mysql', e.message));
  res.json({ ok: true, user: meta.user, password: pass });
}));

router.delete('/:name', a(async (req, res) => {
  const db = v.name(req.params.name, 'database name');
  const usedBy = Object.values(store.get().domains).find(d => d.wordpress?.db === db);
  if (usedBy) return res.status(400).json({ error: `Used by WordPress on ${usedBy.domain}. Uninstall WordPress instead.` });
  const meta = store.get().databases[db];
  await sys.dropDb(db, meta?.user);
  store.update(s => { delete s.databases[db]; });
  if (hosts().length && meta?.user) await syncRemote([meta.user]).catch(e => console.error('remote mysql', e.message));
  res.json({ ok: true });
}));

// ---------- Remote MySQL ----------
// Every panel-managed DB user gets a twin account user@<remote host> with the same password hash
// and the same grants. MariaDB listens publicly only while at least one remote host exists, and
// the firewall only opens 3306 to those hosts.
const fs = require('fs');
const net = require('net');
const { run } = require('../lib/exec');
const CNF = '/etc/mysql/mariadb.conf.d/99-hostpanel.cnf';
const hosts = () => store.get().settings.remoteMysql || [];
const q = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const panelUsers = () => [...new Set(Object.values(store.get().databases).map(d => d.user).filter(Boolean))];

async function syncRemote(extraUsers = []) {
  const want = hosts().map(h => h.host);
  const users = [...new Set([...panelUsers(), ...extraUsers])];
  if (!users.length) return;
  const existing = (await sys.mysql(`SELECT user, host FROM mysql.user WHERE host <> 'localhost' AND user IN (${users.map(q).join(',')});`))
    .trim().split('\n').filter(Boolean).map(l => l.split('\t'));
  for (const [u, h] of existing) if (!want.includes(h) || !panelUsers().includes(u)) await sys.mysql(`DROP USER IF EXISTS ${q(u)}@${q(h)};`);
  for (const u of panelUsers()) {
    let create;
    try { create = (await sys.mysql(`SHOW CREATE USER ${q(u)}@'localhost';`)).trim(); } catch { continue; }
    const grants = (await sys.mysql(`SHOW GRANTS FOR ${q(u)}@'localhost';`)).trim().split('\n').filter(g => !/^GRANT USAGE/.test(g));
    for (const h of want) {
      const hostTok = '`' + h + '`';
      await sys.mysql(`DROP USER IF EXISTS ${q(u)}@${q(h)};`);
      await sys.mysql(create.replace(/@`localhost`/, '@' + hostTok) + ';');
      for (const g of grants) await sys.mysql(g.replace(/@`localhost`/, '@' + hostTok) + ';');
    }
  }
  await sys.mysql('FLUSH PRIVILEGES;');
}

async function applyNetwork(prevHosts) {
  const now = hosts();
  const bind = now.length ? '0.0.0.0' : '127.0.0.1';
  const want = `[mysqld]\nbind-address = ${bind}\n`;
  if (!fs.existsSync(CNF) || fs.readFileSync(CNF, 'utf8') !== want) { fs.writeFileSync(CNF, want); await run('systemctl', ['restart', 'mariadb']); }
  for (const h of prevHosts.filter(p => !now.some(n => n.host === p.host))) {
    await run('ufw', ['delete', 'allow', ...(h.host === '%' ? ['3306/tcp'] : ['from', h.host, 'to', 'any', 'port', '3306', 'proto', 'tcp'])]).catch(() => {});
  }
  for (const h of now) await run('ufw', ['allow', ...(h.host === '%' ? ['3306/tcp'] : ['from', h.host, 'to', 'any', 'port', '3306', 'proto', 'tcp'])]).catch(() => {});
}

router.get('/remote/hosts', a(async (req, res) => res.json({ hosts: hosts(), yourIp: req.ip, serverIp: process.env.SERVER_IP })));

router.post('/remote/hosts', a(async (req, res) => {
  const host = String(req.body.host || '').trim();
  if (host !== '%' && !net.isIP(host)) return res.status(400).json({ error: 'Enter an IP address (or % for any host — not recommended)' });
  if (hosts().some(h => h.host === host)) return res.status(409).json({ error: 'Already added' });
  const prev = hosts();
  store.update(s => { s.settings.remoteMysql = [...prev, { host, note: String(req.body.note || '').slice(0, 60), created: new Date().toISOString() }]; });
  await syncRemote();
  await applyNetwork(prev);
  res.json({ ok: true, note: `Connect to ${process.env.SERVER_IP}:3306 with a database user and its password.` });
}));

router.delete('/remote/hosts/:host', a(async (req, res) => {
  const host = decodeURIComponent(req.params.host);
  const prev = hosts();
  store.update(s => { s.settings.remoteMysql = prev.filter(h => h.host !== host); });
  await syncRemote();
  await applyNetwork(prev);
  res.json({ ok: true });
}));

// ---------- phpMyAdmin one-click login (like cPanel) ----------
// phpMyAdmin "signon" mode: the panel writes a single-use token (hashed, 60 s) that
// /phpmyadmin/hp-signon.php trades for a phpMyAdmin session as a dedicated MySQL admin (hp_pma).
const PMA_DIR = '/usr/share/phpmyadmin';
const PMA_CREDS = '/etc/hostpanel/pma-sso.php';
const PMA_TOKENS = '/var/lib/hostpanel/pma-sso';
const PMA_MARK = '// HostPanel SSO (managed)';
const SIGNON_PHP = `<?php
// HostPanel single sign-on for phpMyAdmin (managed by HostPanel — do not edit)
$fail = function () {
    http_response_code(403);
    echo '<p style="font-family:sans-serif;margin:40px">This phpMyAdmin link has expired. Open phpMyAdmin again from NexaCore.</p>';
    exit;
};
$t = isset($_GET['t']) ? (string) $_GET['t'] : '';
if (!preg_match('/^[a-f0-9]{64}$/', $t)) $fail();
$f = '${PMA_TOKENS}/' . hash('sha256', $t);
if (!is_file($f)) $fail();
$exp = (int) trim((string) file_get_contents($f));
@unlink($f);                                   // single use
if (time() > $exp) $fail();
$c = include '${PMA_CREDS}';
if (!is_array($c) || empty($c['user'])) $fail();
session_name('HPSignon');
session_start();
session_regenerate_id(true);
$_SESSION['PMA_single_signon_user'] = $c['user'];
$_SESSION['PMA_single_signon_password'] = $c['password'];
$_SESSION['PMA_single_signon_host'] = 'localhost';
session_write_close();
header('Location: index.php?server=2');
exit;
`;

async function ensurePmaSso() {
  if (!fs.existsSync(path.join(PMA_DIR, 'index.php'))) throw Object.assign(new Error('phpMyAdmin is not installed'), { status: 400 });
  // 1. dedicated MySQL admin for single sign-on, password readable only by root + www-data (phpMyAdmin's PHP pool)
  if (!fs.existsSync(PMA_CREDS)) {
    const pass = crypto.randomBytes(24).toString('base64').replace(/[+/=]/g, '').slice(0, 28);
    await sys.mysql(`CREATE USER IF NOT EXISTS 'hp_pma'@'localhost' IDENTIFIED BY '${pass}'; ALTER USER 'hp_pma'@'localhost' IDENTIFIED BY '${pass}'; GRANT ALL PRIVILEGES ON *.* TO 'hp_pma'@'localhost' WITH GRANT OPTION; FLUSH PRIVILEGES;`);
    fs.mkdirSync(path.dirname(PMA_CREDS), { recursive: true });
    fs.writeFileSync(PMA_CREDS, `<?php\nreturn ['user' => 'hp_pma', 'password' => '${pass}'];\n`, { mode: 0o640 });
    await run('chown', ['root:www-data', PMA_CREDS]);
  }
  // 2. token directory (www-data must be able to delete used tokens)
  fs.mkdirSync(PMA_TOKENS, { recursive: true, mode: 0o700 });
  await run('chown', ['www-data:www-data', PMA_TOKENS]);
  await run('chmod', ['700', PMA_TOKENS]);
  // 3. sign-on script
  const script = path.join(PMA_DIR, 'hp-signon.php');
  if (!fs.existsSync(script) || fs.readFileSync(script, 'utf8') !== SIGNON_PHP) {
    fs.writeFileSync(script, SIGNON_PHP, { mode: 0o644 });
  }
  // 4. phpMyAdmin server #2 = signon (server #1 keeps the normal username/password login)
  const cfgFile = path.join(PMA_DIR, 'config.inc.php');
  const cfg = fs.readFileSync(cfgFile, 'utf8');
  if (!cfg.includes(PMA_MARK)) {
    fs.writeFileSync(cfgFile, cfg.replace(/\?>\s*$/, '') + `
${PMA_MARK}
$i = 2;
$cfg['Servers'][$i]['auth_type'] = 'signon';
$cfg['Servers'][$i]['host'] = 'localhost';
$cfg['Servers'][$i]['verbose'] = 'NexaCore';
$cfg['Servers'][$i]['SignonSession'] = 'HPSignon';
$cfg['Servers'][$i]['SignonURL'] = 'hp-signon.php';
$cfg['Servers'][$i]['LogoutURL'] = 'index.php?server=1';
$cfg['ServerDefault'] = 1;
`);
  }
}

router.post('/pma-sso', a(async (req, res) => {
  await ensurePmaSso();
  // clean old tokens, then issue a new one
  for (const f of fs.readdirSync(PMA_TOKENS)) {
    try { if (Date.now() - fs.statSync(path.join(PMA_TOKENS, f)).mtimeMs > 120000) fs.unlinkSync(path.join(PMA_TOKENS, f)); } catch {}
  }
  const token = crypto.randomBytes(32).toString('hex');
  const file = path.join(PMA_TOKENS, crypto.createHash('sha256').update(token).digest('hex'));
  fs.writeFileSync(file, String(Math.floor(Date.now() / 1000) + 60), { mode: 0o600 });
  await run('chown', ['www-data:www-data', file]);
  res.json({ ok: true, url: `/phpmyadmin/hp-signon.php?t=${token}` });
}));

router.syncRemote = syncRemote;
module.exports = router;
