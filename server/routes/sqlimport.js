// Import a .sql / .sql.gz / .sql.zip file from a site's folder into a MySQL database.
// Streams the dump straight into the mysql client (no size or time limit, no PHP),
// and for WordPress sites sets $table_prefix in wp-config.php to match the imported tables.
const express = require('express');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const v = require('../lib/validate');
const sys = require('../lib/system');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const a = require('../lib/wrap');

const router = express.Router();
const SQL_RE = /\.sql(\.gz|\.zip)?$/i;
const DB_RE = /^[A-Za-z0-9_$-]{1,64}$/;
const SYSTEM_DBS = ['mysql', 'information_schema', 'performance_schema', 'sys'];

function bad(m, s = 400) { const e = new Error(m); e.status = s; return e; }
function site(domainRaw) {
  const domain = v.domain(domainRaw);
  const rec = store.get().domains[domain];
  if (!rec) throw bad('Domain not found', 404);
  return { domain, rec, root: sys.siteRoot(domain) };
}
const inside = (root, p) => p === root || p.startsWith(root + path.sep);
function sqlFile(root, rel) {
  const p = path.resolve(root, '.' + path.sep + String(rel || '').replace(/\0/g, ''));
  if (!inside(root, p)) throw bad('Path outside the site folder');
  let real; try { real = fs.realpathSync(p); } catch { throw bad('File not found', 404); }
  if (!inside(root, real) || !fs.statSync(real).isFile()) throw bad('Not a file');
  if (!SQL_RE.test(real)) throw bad('Choose a .sql, .sql.gz or .sql.zip file');
  return real;
}
const wpConfig = domain => path.join(sys.docRoot(domain), 'wp-config.php');
function wpDbName(domain) {
  try { return fs.readFileSync(wpConfig(domain), 'utf8').match(/DB_NAME['"]\s*,\s*['"]([^'"]+)['"]/)?.[1] || null; } catch { return null; }
}

// Databases offered for this site (WordPress DB first)
router.get('/:domain/targets', a(async (req, res) => {
  const { domain } = site(req.params.domain);
  const live = (await sys.listDbs()).map(d => d.name).filter(n => !SYSTEM_DBS.includes(n));
  const meta = store.get().databases;
  const wp = wpDbName(domain);
  const mine = live.filter(n => n === wp || meta[n]?.domain === domain);
  res.json({ suggested: wp && live.includes(wp) ? wp : mine[0] || null, mine, all: live });
}));

// Stream (decompressed) dump into `mysql <db>`
function pipeImport(file, db, log) {
  return new Promise((resolve, reject) => {
    const mysql = spawn('mysql', ['--max-allowed-packet=1G', '--default-character-set=utf8mb4', db]);
    let err = '', src;
    mysql.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    mysql.on('error', reject);
    if (/\.gz$/i.test(file)) src = spawn('gzip', ['-dc', file]);
    else if (/\.zip$/i.test(file)) src = spawn('unzip', ['-p', file]);
    let input;
    if (src) { src.on('error', reject); src.stderr.on('data', d => log(String(d).trim())); input = src.stdout; }
    else input = fs.createReadStream(file).on('error', reject);
    let sent = 0;
    input.on('data', d => { sent += d.length; });
    input.pipe(mysql.stdin);
    mysql.stdin.on('error', () => {});                       // mysql exited early; reported via exit code
    const tick = setInterval(() => log(`… ${(sent / 1048576).toFixed(0)} MB imported`), 15000);
    mysql.on('close', code => {
      clearInterval(tick);
      if (code === 0) resolve();
      else reject(new Error(err.trim().split('\n').slice(-3).join(' ') || `mysql exited with code ${code}`));
    });
  });
}

async function detectPrefix(db) {
  const out = await sys.mysql(`SELECT table_name FROM information_schema.tables WHERE table_schema='${db}' AND table_name LIKE '%options'`);
  const opts = out.split('\n').map(s => s.trim()).filter(Boolean);
  for (const t of opts) {
    const pfx = t.slice(0, -'options'.length);
    const has = await sys.mysql(`SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${db}' AND table_name IN ('${pfx}posts','${pfx}users')`);
    if (Number(has.trim()) === 2 && /^[A-Za-z0-9_]*$/.test(pfx)) return pfx;
  }
  return null;
}

async function runImport(domain, file, db, replace, log) {
  log(`File: ${path.basename(file)} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB)`);
  if (replace) {
    log(`Emptying database ${db} (user permissions are kept)`);
    await sys.mysql(`DROP DATABASE \`${db}\`; CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`);
  }
  log('Importing… (large dumps can take several minutes)');
  await pipeImport(file, db, log);
  log('Import finished');
  // WordPress: match $table_prefix to the imported tables
  if (wpDbName(domain) === db) {
    const pfx = await detectPrefix(db);
    if (pfx !== null) {
      const f = wpConfig(domain);
      const src = fs.readFileSync(f, 'utf8');
      const next = src.replace(/^\s*\$table_prefix\s*=\s*['"][^'"]*['"]\s*;/m, `$table_prefix = '${pfx}';`);
      if (next !== src) { fs.writeFileSync(f, next); log(`wp-config.php: $table_prefix set to '${pfx}'`); }
      else log(`Table prefix: '${pfx}' (already set)`);
    } else log('No WordPress tables found in this dump — wp-config.php left unchanged');
  }
}

async function checkDb(db) {
  if (!DB_RE.test(db) || SYSTEM_DBS.includes(db)) throw bad('Choose a database');
  const live = (await sys.listDbs()).map(d => d.name);
  if (!live.includes(db)) throw bad(`Database ${db} does not exist`, 404);
  return db;
}

// Import a .sql file that is already in the site's folder
router.post('/:domain/import-sql', a(async (req, res) => {
  const { domain, root } = site(req.params.domain);
  const file = sqlFile(root, req.body.path);
  const db = await checkDb(String(req.body.db || ''));
  const replace = req.body.replace !== false;
  const job = jobs.start(`Import ${path.basename(file)} → ${db}`, log => runImport(domain, file, db, replace, log));
  res.json({ job: job.id });
}));

// ---- Upload + import from the browser: parallel chunks (the browser gzips .sql first) ----
const UP_DIR = '/var/tmp/hostpanel-uploads';
const ID_RE = /^[a-f0-9]{16,32}$/;
const upDir = id => path.join(UP_DIR, 'sql-' + id);

router.post('/:domain/sql-chunk', express.raw({ type: () => true, limit: '64mb' }), a(async (req, res) => {
  site(req.params.domain);
  const id = String(req.query.id || ''), i = Number(req.query.i);
  if (!ID_RE.test(id) || !Number.isInteger(i) || i < 0 || i > 200000) throw bad('Invalid chunk');
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('Empty chunk');
  fs.mkdirSync(upDir(id), { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(path.join(upDir(id), String(i)), req.body);
  res.json({ ok: true });
}));

router.post('/:domain/sql-finish', a(async (req, res) => {
  const { domain, rec } = site(req.params.domain);
  const id = String(req.body.id || ''), chunks = Number(req.body.chunks);
  if (!ID_RE.test(id) || !Number.isInteger(chunks) || chunks < 1 || chunks > 200000) throw bad('Invalid upload');
  const name = String(req.body.name || 'dump.sql');
  const ext = /\.gz$/i.test(name) ? '.sql.gz' : /\.zip$/i.test(name) ? '.sql.zip' : '.sql';
  const db = await checkDb(String(req.body.db || wpDbName(domain) || rec.wordpress?.db || ''));
  const replace = req.body.replace !== false;
  const dir = upDir(id);
  for (let i = 0; i < chunks; i++) if (!fs.existsSync(path.join(dir, String(i)))) throw bad(`Upload incomplete (part ${i + 1} missing) — try again`);

  const job = jobs.start(`Import ${name} → ${db}`, async log => {
    try {
      const file = path.join(dir, 'import' + ext);
      log(`Joining ${chunks} uploaded part(s)`);
      const out = fs.createWriteStream(file);
      for (let i = 0; i < chunks; i++) {
        const part = path.join(dir, String(i));
        await new Promise((ok, fail) => { const r = fs.createReadStream(part); r.on('error', fail); r.on('end', ok); r.pipe(out, { end: false }); });
        fs.unlinkSync(part);
      }
      await new Promise(ok => out.end(ok));
      await runImport(domain, file, db, replace, log);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  res.json({ job: job.id, db });
}));

// Remove abandoned uploads older than a day
setInterval(() => {
  try {
    for (const n of fs.readdirSync(UP_DIR)) {
      const p = path.join(UP_DIR, n);
      if (n.startsWith('sql-') && Date.now() - fs.statSync(p).mtimeMs > 86400000) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch {}
}, 3600000).unref();

module.exports = router;
