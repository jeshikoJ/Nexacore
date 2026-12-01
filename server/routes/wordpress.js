// WordPress manager: install, uninstall, backup, restore, update — via WP-CLI as the site user.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const v = require('../lib/validate');
const sys = require('../lib/system');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const { run, asUser } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const rand = n => crypto.randomBytes(n).toString('hex');
const genPass = () => crypto.randomBytes(18).toString('base64').replace(/[+/=]/g, '').slice(0, 20);
const backupDir = d => path.join(sys.BACKUP_DIR, d);
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

function site(domain) {
  const rec = store.get().domains[domain];
  if (!rec) { const e = new Error('Domain not found'); e.status = 404; throw e; }
  return rec;
}
const wpOpts = (rec, opts) => ({ cwd: sys.siteRoot(rec.domain), env: { ...process.env, HOME: sys.siteRoot(rec.domain) }, ...opts });
const wp = (rec, args, opts) => asUser(rec.user, 'wp', [`--path=${sys.docRoot(rec.domain)}`, '--skip-plugins', '--skip-themes', ...args], wpOpts(rec, opts));
const wpFull = (rec, args, opts) => asUser(rec.user, 'wp', [`--path=${sys.docRoot(rec.domain)}`, ...args], wpOpts(rec, opts));

function listBackups(domain) {
  const dir = backupDir(domain);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.tar.gz')).map(f => {
    const st = fs.statSync(path.join(dir, f));
    return { file: f, size: st.size, created: st.mtime };
  }).sort((x, y) => y.created - x.created);
}

async function emptyDocroot(domain) {
  const root = sys.docRoot(domain);
  for (const f of fs.readdirSync(root)) await run('rm', ['-rf', '--one-file-system', path.join(root, f)]);
}

async function doBackup(rec, log) {
  const d = rec.domain;
  fs.mkdirSync(backupDir(d), { recursive: true, mode: 0o700 });
  const work = fs.mkdtempSync(path.join(sys.BACKUP_DIR, '.work-'));
  const file = `${d}_${stamp()}.tar.gz`;
  try {
    if (rec.wordpress?.db) {
      log(`Dumping database ${rec.wordpress.db}`);
      await run('mysqldump', ['--single-transaction', '--routines', '--triggers', `--result-file=${path.join(work, 'database.sql')}`, rec.wordpress.db]);
    }
    fs.writeFileSync(path.join(work, 'hostpanel.json'), JSON.stringify({ domain: d, wordpress: rec.wordpress, php: rec.php, created: new Date() }, null, 2));
    log('Archiving files');
    await run('tar', ['-czf', path.join(backupDir(d), file), '-C', sys.siteRoot(d), 'public_html', '-C', work, '.'], { timeout: 3600000 });
    fs.chmodSync(path.join(backupDir(d), file), 0o600);
    log(`Backup saved: ${file}`);
    return { file };
  } finally { await run('rm', ['-rf', work]); }
}

router.get('/', a(async (req, res) => {
  const out = [];
  for (const rec of Object.values(store.get().domains).sort((x, y) => x.domain.localeCompare(y.domain))) {
    let version = null;
    if (rec.wordpress) version = (await wp(rec, ['core', 'version']).catch(() => '')).trim() || null;
    out.push({ domain: rec.domain, php: rec.php, wordpress: rec.wordpress ? { ...rec.wordpress, version } : null,
      ssl: sys.hasCert(rec.domain), backups: listBackups(rec.domain).length });
  }
  res.json({ sites: out });
}));

router.post('/install', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = site(domain);
  if (rec.wordpress) return res.status(409).json({ error: 'WordPress is already installed on this domain' });
  const title = v.text(req.body.title || domain, 100);
  const adminUser = v.wpUser(req.body.adminUser || 'admin');
  const adminPass = req.body.adminPass ? v.password(req.body.adminPass) : genPass();
  const adminEmail = v.email(req.body.adminEmail);
  const locale = /^[a-z]{2}(_[A-Z]{2})?$/.test(req.body.locale || '') ? req.body.locale : 'en_US';
  const force = req.body.force === true;

  const root = sys.docRoot(domain);
  const existing = fs.readdirSync(root).filter(f => f !== 'index.html');
  if (existing.length && !force) return res.status(400).json({ error: `public_html is not empty (${existing.slice(0, 5).join(', ')}…). Tick "overwrite" to continue.` });

  const db = `wp_${v.dbPrefix(domain)}_${rand(2)}`;
  const dbPass = genPass();
  const proto = sys.hasCert(domain) ? 'https' : 'http';

  const job = jobs.start(`Install WordPress on ${domain}`, async log => {
    log('Cleaning document root'); await emptyDocroot(domain);
    log(`Creating database ${db}`); await sys.createDb(db, db, dbPass);
    try {
      log('Downloading WordPress'); await wp(rec, ['core', 'download', `--locale=${locale}`], { timeout: 300000 });
      log('Writing wp-config.php');
      await wp(rec, ['config', 'create', `--dbname=${db}`, `--dbuser=${db}`, `--dbpass=${dbPass}`, '--dbhost=localhost',
        `--dbprefix=wp${rand(2)}_`, '--skip-check']);
      await wp(rec, ['config', 'set', 'FS_METHOD', 'direct']);
      await wp(rec, ['config', 'set', 'DISALLOW_FILE_EDIT', 'true', '--raw']);
      log('Running installer');
      await wp(rec, ['core', 'install', `--url=${proto}://${domain}`, `--title=${title}`, `--admin_user=${adminUser}`,
        `--admin_password=${adminPass}`, `--admin_email=${adminEmail}`, '--skip-email']);
      await wp(rec, ['rewrite', 'structure', '/%postname%/']).catch(() => {});
      await sys.fixPerms(domain, rec.user);
    } catch (e) {
      log('Install failed — rolling back database');
      await sys.dropDb(db, db).catch(() => {});
      throw e;
    }
    store.update(s => {
      s.domains[domain].wordpress = { db, dbUser: db, adminUser, adminEmail, installed: new Date().toISOString() };
      s.databases[db] = { name: db, user: db, domain, created: new Date().toISOString() };
    });
    log(`Admin URL: ${proto}://${domain}/wp-admin/`);
    log(`Admin user: ${adminUser}`);
    return { adminUrl: `${proto}://${domain}/wp-admin/`, adminUser, adminPass };
  });
  res.json({ job: job.id, adminUser, adminPass });
}));

router.post('/uninstall', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = site(domain);
  if (!rec.wordpress) return res.status(400).json({ error: 'WordPress is not installed here' });
  const backupFirst = req.body.backup !== false;
  const job = jobs.start(`Uninstall WordPress from ${domain}`, async log => {
    if (backupFirst) await doBackup(rec, log);
    log(`Dropping database ${rec.wordpress.db}`);
    await sys.dropDb(rec.wordpress.db, rec.wordpress.dbUser);
    log('Removing files'); await emptyDocroot(domain);
    fs.writeFileSync(path.join(sys.docRoot(domain), 'index.html'), `<!doctype html><title>${domain}</title><h1>${domain}</h1>\n`);
    await sys.fixPerms(domain, rec.user);
    store.update(s => { delete s.databases[rec.wordpress.db]; s.domains[domain].wordpress = null; });
  });
  res.json({ job: job.id });
}));

router.post('/backup', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = site(domain);
  const job = jobs.start(`Backup ${domain}`, log => doBackup(rec, log));
  res.json({ job: job.id });
}));

router.post('/restore', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const file = v.backupFile(req.body.file);
  const archive = path.join(backupDir(domain), file);
  if (!fs.existsSync(archive)) return res.status(404).json({ error: 'Backup not found' });
  const job = jobs.start(`Restore ${domain} from ${file}`, async log => {
    const rec = site(domain);
    const work = fs.mkdtempSync(path.join(sys.BACKUP_DIR, '.restore-'));
    try {
      log('Extracting archive');
      await run('tar', ['-xzf', archive, '-C', work, '--no-same-owner'], { timeout: 3600000 });
      if (!fs.existsSync(path.join(work, 'public_html'))) throw new Error('Archive has no public_html');
      log('Restoring files');
      await run('rsync', ['-a', '--delete', path.join(work, 'public_html') + '/', sys.docRoot(domain) + '/']);
      await sys.fixPerms(domain, rec.user);
      const sql = path.join(work, 'database.sql');
      if (fs.existsSync(sql)) {
        let wpRec = rec.wordpress;
        if (!wpRec) {                       // restoring onto a site with no WP record: new DB, point wp-config at it
          const db = `wp_${v.dbPrefix(domain)}_${rand(2)}`, pass = genPass();
          log(`Creating database ${db}`);
          await sys.createDb(db, db, pass);
          await wp(rec, ['config', 'set', 'DB_NAME', db]);
          await wp(rec, ['config', 'set', 'DB_USER', db]);
          await wp(rec, ['config', 'set', 'DB_PASSWORD', pass]);
          let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(work, 'hostpanel.json'), 'utf8')).wordpress || {}; } catch {}
          wpRec = { db, dbUser: db, adminUser: meta.adminUser || '', adminEmail: meta.adminEmail || '', installed: new Date().toISOString() };
          store.update(s => { s.domains[domain].wordpress = wpRec; s.databases[db] = { name: db, user: db, domain, created: new Date().toISOString() }; });
        } else {
          // keep wp-config pointing at the panel's DB credentials
          await wp(rec, ['config', 'set', 'DB_NAME', wpRec.db]);
          await wp(rec, ['config', 'set', 'DB_USER', wpRec.dbUser]);
          const pass = genPass();
          await sys.setDbUserPassword(wpRec.dbUser, pass);
          await wp(rec, ['config', 'set', 'DB_PASSWORD', pass]);
        }
        log(`Importing database into ${wpRec.db}`);
        await sys.mysql(`DROP DATABASE IF EXISTS \`${wpRec.db}\`; CREATE DATABASE \`${wpRec.db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`);
        await run('sh', ['-c', 'mysql "$1" < "$2"', 'sh', wpRec.db, sql], { timeout: 3600000 });
      }
      log('Restore complete');
    } finally { await run('rm', ['-rf', work]); }
  });
  res.json({ job: job.id });
}));

router.get('/backups/:domain', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  site(domain);
  res.json({ backups: listBackups(domain) });
}));

router.get('/backups/:domain/:file', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const file = v.backupFile(req.params.file);
  const p = path.join(backupDir(domain), file);
  if (!fs.existsSync(p)) return res.status(404).json({ error: 'Not found' });
  res.download(p, file);
}));

router.delete('/backups/:domain/:file', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const file = v.backupFile(req.params.file);
  const p = path.join(backupDir(domain), file);
  if (fs.existsSync(p)) fs.unlinkSync(p);
  res.json({ ok: true });
}));

// Update core, plugins and themes
router.post('/update', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = site(domain);
  if (!rec.wordpress) return res.status(400).json({ error: 'WordPress is not installed here' });
  const job = jobs.start(`Update WordPress on ${domain}`, async log => {
    if (req.body.backup !== false) await doBackup(rec, log);
    for (const args of [['core', 'update'], ['core', 'update-db'], ['plugin', 'update', '--all'], ['theme', 'update', '--all']]) {
      log(`wp ${args.join(' ')}`);
      (await wpFull(rec, args, { timeout: 600000 })).split('\n').filter(Boolean).forEach(log);
    }
  });
  res.json({ job: job.id });
}));

// Reset a WP admin password
// ---------- One-click login (like cPanel / Softaculous) ----------
// A must-use plugin accepts a single-use token stored (hashed) in a WP option; the option is
// deleted on the first attempt, so a token can't be replayed or brute-forced. Valid for 60 s.
const SSO_PLUGIN = `<?php
/**
 * Plugin Name: NexaCore one-click login
 * Description: Lets the HostPanel control panel log the admin in with a single-use link. Managed by HostPanel.
 */
if (!defined('ABSPATH')) exit;
add_action('init', function () {
    if (empty($_GET['hostpanel_sso'])) return;
    $data = get_option('hostpanel_sso');
    delete_option('hostpanel_sso');
    nocache_headers();
    if (!is_array($data) || empty($data['hash']) || empty($data['exp']) || empty($data['user'])) wp_die('This login link has expired. Use the Login button in NexaCore again.', 'Login link expired', array('response' => 403));
    if (time() > (int) $data['exp'] || !hash_equals((string) $data['hash'], hash('sha256', (string) $_GET['hostpanel_sso']))) wp_die('This login link is invalid or expired. Use the Login button in NexaCore again.', 'Login link expired', array('response' => 403));
    $user = get_user_by('login', $data['user']);
    if (!$user) wp_die('User not found.', 'Login failed', array('response' => 403));
    wp_clear_auth_cookie();
    wp_set_current_user($user->ID);
    wp_set_auth_cookie($user->ID, false, is_ssl());
    do_action('wp_login', $user->user_login, $user);
    wp_safe_redirect(admin_url());
    exit;
}, 1);
`;

router.post('/sso', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = site(domain);
  if (!rec.wordpress) return res.status(400).json({ error: 'WordPress is not installed here' });
  const root = sys.docRoot(domain);
  // install/refresh the mu-plugin
  const muDir = path.join(root, 'wp-content', 'mu-plugins');
  fs.mkdirSync(muDir, { recursive: true });
  const file = path.join(muDir, 'hostpanel-sso.php');
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== SSO_PLUGIN) fs.writeFileSync(file, SSO_PLUGIN);
  await run('chown', ['-R', `${rec.user}:www-data`, muDir]);
  // pick the admin: the one the panel installed with, else the first administrator
  let user = rec.wordpress.adminUser;
  const admins = (await wp(rec, ['user', 'list', '--role=administrator', '--field=user_login']).catch(() => '')).trim().split('\n').filter(Boolean);
  if (!user || !admins.includes(user)) user = admins[0];
  if (!user) return res.status(400).json({ error: 'No administrator account found in this WordPress site' });
  const token = crypto.randomBytes(32).toString('hex');
  const payload = JSON.stringify({ hash: crypto.createHash('sha256').update(token).digest('hex'), exp: Math.floor(Date.now() / 1000) + 60, user });
  await wp(rec, ['option', 'update', 'hostpanel_sso', payload, '--format=json', '--autoload=no']);
  const home = (await wp(rec, ['option', 'get', 'home']).catch(() => '')).trim().replace(/\/$/, '') || `${sys.hasCert(domain) ? 'https' : 'http'}://${domain}`;
  res.json({ ok: true, user, url: `${home}/?hostpanel_sso=${token}` });
}));

router.post('/password', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = site(domain);
  if (!rec.wordpress) return res.status(400).json({ error: 'WordPress is not installed here' });
  const user = v.wpUser(req.body.user || rec.wordpress.adminUser);
  const pass = req.body.password ? v.password(req.body.password) : genPass();
  await wp(rec, ['user', 'update', user, `--user_pass=${pass}`, '--skip-email']);
  res.json({ ok: true, user, password: pass });
}));

// ---------- Scheduled backups (any domain; WordPress sites include the database) ----------
router.get('/schedules', a(async (req, res) => {
  const sched = store.get().settings.backupSchedules || {};
  res.json({ schedules: Object.keys(store.get().domains).sort().map(d => ({ domain: d, ...(sched[d] || { freq: 'off' }), count: listBackups(d).length })) });
}));

router.post('/schedules', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  site(domain);
  const freq = ['off', 'daily', 'weekly'].includes(req.body.freq) ? req.body.freq : 'off';
  const hour = Math.min(23, Math.max(0, Number(req.body.hour) || 2));
  const keep = Math.min(60, Math.max(1, Number(req.body.keep) || 7));
  store.update(s => {
    s.settings.backupSchedules ||= {};
    if (freq === 'off') delete s.settings.backupSchedules[domain];
    else s.settings.backupSchedules[domain] = { freq, hour, keep, last: s.settings.backupSchedules[domain]?.last || null };
  });
  res.json({ ok: true });
}));

// Called every 10 minutes by the scheduler
async function runSchedules() {
  const sched = store.get().settings.backupSchedules || {};
  const now = new Date();
  for (const [domain, s] of Object.entries(sched)) {
    const rec = store.get().domains[domain];
    if (!rec) continue;
    const last = s.last ? new Date(s.last) : null;
    const gap = s.freq === 'weekly' ? 7 * 86400000 - 3600000 : 86400000 - 3600000;
    if (now.getHours() !== s.hour || (last && now - last < gap)) continue;
    store.update(st => { st.settings.backupSchedules[domain].last = now.toISOString(); });
    jobs.start(`Scheduled backup ${domain}`, async log => {
      await doBackup(rec, log);
      const old = listBackups(domain).slice(s.keep);
      for (const b of old) { fs.unlinkSync(path.join(backupDir(domain), b.file)); log(`Pruned ${b.file}`); }
    });
  }
}
router.startScheduler = () => { setInterval(() => runSchedules().catch(e => console.error('scheduler', e)), 600000); setTimeout(() => runSchedules().catch(() => {}), 30000); };
router.doBackup = doBackup;

module.exports = router;
