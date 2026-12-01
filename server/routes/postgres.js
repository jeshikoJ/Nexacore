// PostgreSQL: databases + users (SQL is fed to psql on stdin, so passwords never appear in `ps`).
// Web admin: Adminer at /dbadmin/ (supports PostgreSQL and MySQL; phpPgAdmin is unmaintained).
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const { run, runInput, stream } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const NAME_RE = /^[a-z][a-z0-9_]{0,40}$/;
const RESERVED = ['postgres', 'template0', 'template1', 'public'];
const genPass = () => crypto.randomBytes(18).toString('base64').replace(/[+/=]/g, '').slice(0, 20);
const bad = m => { const e = new Error(m); e.status = 400; return e; };
const name = (n, label) => { n = String(n || '').trim().toLowerCase(); if (!NAME_RE.test(n) || RESERVED.includes(n)) throw bad(`Invalid ${label}: a-z, 0-9, _ (start with a letter)`); return n; };
const lit = s => "'" + String(s).replace(/'/g, "''") + "'";            // SQL string literal
const installed = () => fs.existsSync('/usr/bin/psql') && fs.existsSync('/usr/lib/postgresql');

const psql = sql => runInput('runuser', ['-u', 'postgres', '--', 'psql', '-X', '-q', '-At', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], sql, { cwd: '/tmp' });

async function status() {
  if (!installed()) return 'not installed';
  try { return (await run('systemctl', ['is-active', 'postgresql'])).trim(); } catch { return 'inactive'; }
}

router.get('/', a(async (req, res) => {
  const st = await status();
  if (st !== 'active') return res.json({ status: st, databases: [], users: [] });
  const version = (await psql('SHOW server_version;')).trim();
  const dbs = (await psql(`SELECT datname, pg_database_size(datname), pg_get_userbyid(datdba) FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres' ORDER BY 1;`))
    .trim().split('\n').filter(Boolean).map(l => { const [n, size, owner] = l.split('|'); return { name: n, size: Number(size), owner }; });
  const users = (await psql(`SELECT rolname FROM pg_roles WHERE rolcanlogin AND rolname <> 'postgres' ORDER BY 1;`)).trim().split('\n').filter(Boolean);
  res.json({ status: st, version, databases: dbs, users, adminer: fs.existsSync('/usr/share/adminer/index.php') ? '/dbadmin/' : null });
}));

router.post('/install', a(async (req, res) => {
  const job = jobs.start('Install PostgreSQL', async log => {
    await stream('apt-get', ['install', '-y', 'postgresql', 'postgresql-contrib'], log);
    await run('systemctl', ['enable', '--now', 'postgresql']);
    log('✔ PostgreSQL listening on 127.0.0.1:5432');
  });
  res.json({ job: job.id });
}));

router.post('/databases', a(async (req, res) => {
  const db = name(req.body.name, 'database name');
  const user = name(req.body.user || db, 'username');
  const pass = req.body.password && String(req.body.password).length >= 8 ? String(req.body.password).slice(0, 128) : genPass();
  const exists = (await psql(`SELECT 1 FROM pg_roles WHERE rolname = ${lit(user)};`)).trim();
  if (!exists) await psql(`CREATE ROLE "${user}" LOGIN PASSWORD ${lit(pass)};`);
  else if (req.body.password) await psql(`ALTER ROLE "${user}" PASSWORD ${lit(pass)};`);
  await psql(`CREATE DATABASE "${db}" OWNER "${user}" ENCODING 'UTF8' TEMPLATE template0;`);
  await psql(`REVOKE ALL ON DATABASE "${db}" FROM PUBLIC;`);
  store.update(s => { s.settings.pgDbs ||= {}; s.settings.pgDbs[db] = { created: new Date().toISOString() }; });
  res.json({ ok: true, db, user, password: exists && !req.body.password ? '(existing user — password unchanged)' : pass,
    uri: `postgresql://${user}:${exists && !req.body.password ? '<password>' : encodeURIComponent(pass)}@127.0.0.1:5432/${db}` });
}));

router.post('/users/:user/password', a(async (req, res) => {
  const user = name(req.params.user, 'username');
  const pass = req.body.password && String(req.body.password).length >= 8 ? String(req.body.password).slice(0, 128) : genPass();
  await psql(`ALTER ROLE "${user}" PASSWORD ${lit(pass)};`);
  res.json({ ok: true, user, password: pass });
}));

router.post('/databases/:db/grant', a(async (req, res) => {
  const db = name(req.params.db, 'database name');
  const user = name(req.body.user, 'username');
  const pass = genPass();
  const exists = (await psql(`SELECT 1 FROM pg_roles WHERE rolname = ${lit(user)};`)).trim();
  if (!exists) await psql(`CREATE ROLE "${user}" LOGIN PASSWORD ${lit(pass)};`);
  await psql(`GRANT ALL PRIVILEGES ON DATABASE "${db}" TO "${user}";`);
  await runInput('runuser', ['-u', 'postgres', '--', 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db], `GRANT ALL ON SCHEMA public TO "${user}";`, { cwd: '/tmp' });
  res.json({ ok: true, user, password: exists ? '(existing user — password unchanged)' : pass });
}));

router.delete('/databases/:db', a(async (req, res) => {
  const db = name(req.params.db, 'database name');
  await psql(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE);`);
  store.update(s => { if (s.settings.pgDbs) delete s.settings.pgDbs[db]; });
  res.json({ ok: true });
}));

router.delete('/users/:user', a(async (req, res) => {
  const user = name(req.params.user, 'username');
  const owns = (await psql(`SELECT datname FROM pg_database WHERE pg_get_userbyid(datdba) = ${lit(user)};`)).trim();
  if (owns) throw bad(`${user} owns: ${owns.split('\n').join(', ')}. Drop those databases first.`);
  await psql(`DROP ROLE IF EXISTS "${user}";`);
  res.json({ ok: true });
}));

router.post('/databases/:db/backup', a(async (req, res) => {
  const db = name(req.params.db, 'database name');
  const dir = '/var/backups/hostpanel/_postgres';
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  await run('chown', ['postgres', dir]);
  const file = `${dir}/${db}_${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}.dump`;
  const job = jobs.start(`pg_dump ${db}`, async log => {
    await stream('runuser', ['-u', 'postgres', '--', 'pg_dump', '-Fc', '-f', file, db], log, { cwd: '/tmp' });
    log(`Saved ${file}`);
  });
  res.json({ job: job.id });
}));

module.exports = router;
