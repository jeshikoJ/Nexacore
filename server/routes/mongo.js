// MongoDB: install (official repo, auth on, localhost only), databases + users.
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const { run, stream } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const MONGO_VER = '8.0';
const NAME_RE = /^[a-z][a-z0-9_]{0,40}$/;
const genPass = () => crypto.randomBytes(18).toString('base64').replace(/[+/=]/g, '').slice(0, 22);
const installed = () => fs.existsSync('/usr/bin/mongod');
const name = (n, label) => { n = String(n || '').trim().toLowerCase(); if (!NAME_RE.test(n) || ['admin', 'local', 'config'].includes(n)) { const e = new Error(`Invalid ${label}`); e.status = 400; throw e; } return n; };

// Run a mongosh script as the admin user. Credentials go in a 0600 temp file, never on the command line.
async function mongo(body, { noAuth = false } = {}) {
  const adminPass = store.get().settings.mongo?.adminPass;
  const uri = noAuth ? 'mongodb://127.0.0.1:27017/admin' : `mongodb://hpadmin:${encodeURIComponent(adminPass)}@127.0.0.1:27017/admin?authSource=admin`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpmongo-'));
  const file = path.join(dir, 's.js');
  fs.writeFileSync(file, `const conn = connect(${JSON.stringify(uri)});\nconst out = (function(db){ ${body} })(conn);\nprint(JSON.stringify(out === undefined ? null : out));\n`, { mode: 0o600 });
  try {
    const raw = await run('mongosh', ['--nodb', '--quiet', file], { timeout: 60000 });
    const last = raw.trim().split('\n').pop();
    return JSON.parse(last);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

async function status() {
  if (!installed()) return 'not installed';
  try { return (await run('systemctl', ['is-active', 'mongod'])).trim(); } catch { return 'inactive'; }
}

router.get('/', a(async (req, res) => {
  const st = await status();
  let databases = [], version = null, cpuOk = true;
  try { cpuOk = /\bavx\b/.test(fs.readFileSync('/proc/cpuinfo', 'utf8')); } catch {}
  if (st === 'active' && store.get().settings.mongo?.adminPass) {
    try {
      const r = await mongo(`
        const list = db.adminCommand({ listDatabases: 1 }).databases.filter(d => !['admin','local','config'].includes(d.name));
        return { version: db.version(), dbs: list.map(d => ({ name: d.name, size: d.sizeOnDisk,
          users: db.getSiblingDB(d.name).getUsers().users.map(u => u.user),
          collections: db.getSiblingDB(d.name).getCollectionNames().length })) };`);
      databases = r.dbs; version = r.version;
    } catch (e) { return res.json({ status: st, error: e.message, databases: [], cpuOk }); }
  }
  res.json({ status: st, version, databases, cpuOk, meta: store.get().settings.mongoDbs || {} });
}));

router.post('/install', a(async (req, res) => {
  if (installed()) return res.status(400).json({ error: 'MongoDB is already installed' });
  const job = jobs.start(`Install MongoDB ${MONGO_VER}`, async log => {
    if (!/\bavx\b/.test(fs.readFileSync('/proc/cpuinfo', 'utf8'))) throw new Error('This CPU has no AVX support — MongoDB 5+ cannot run. Ask your provider to enable AVX (CPU host passthrough).');
    const codename = (await run('lsb_release', ['-cs'])).trim();
    const dist = ['jammy', 'noble'].includes(codename) ? codename : 'jammy';
    const keyring = `/usr/share/keyrings/mongodb-server-${MONGO_VER}.gpg`;
    log('Adding MongoDB repository');
    await run('sh', ['-c', `curl -fsSL https://www.mongodb.org/static/pgp/server-${MONGO_VER}.asc | gpg --dearmor --yes -o ${keyring}`]);
    fs.writeFileSync(`/etc/apt/sources.list.d/mongodb-org-${MONGO_VER}.list`,
      `deb [ arch=amd64,arm64 signed-by=${keyring} ] https://repo.mongodb.org/apt/ubuntu ${dist}/mongodb-org/${MONGO_VER} multiverse\n`);
    await stream('apt-get', ['update', '-y'], log);
    await stream('apt-get', ['install', '-y', 'mongodb-org'], log);
    await run('systemctl', ['enable', '--now', 'mongod']);
    log('Waiting for mongod');
    for (let i = 0; i < 30; i++) { try { await mongo('return db.adminCommand({ping:1}).ok;', { noAuth: true }); break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
    const adminPass = genPass();
    log('Creating admin user and enabling authentication');
    await mongo(`db.getSiblingDB('admin').createUser({ user: 'hpadmin', pwd: ${JSON.stringify(adminPass)}, roles: ['root'] }); return true;`, { noAuth: true });
    store.update(s => { s.settings.mongo = { adminPass, installed: new Date().toISOString() }; });
    fs.writeFileSync('/root/hostpanel-mongo-admin.txt', `user: hpadmin\npassword: ${adminPass}\nuri: mongodb://hpadmin:${adminPass}@127.0.0.1:27017/admin\n`, { mode: 0o600 });
    let conf = fs.readFileSync('/etc/mongod.conf', 'utf8');
    if (!/^security:/m.test(conf)) conf += '\nsecurity:\n  authorization: enabled\n';
    conf = conf.replace(/bindIp:.*$/m, 'bindIp: 127.0.0.1');
    fs.writeFileSync('/etc/mongod.conf', conf);
    await run('systemctl', ['restart', 'mongod']);
    await new Promise(r => setTimeout(r, 3000));
    log('✔ MongoDB ready on 127.0.0.1:27017 (auth enabled). Admin credentials: /root/hostpanel-mongo-admin.txt');
  });
  res.json({ job: job.id });
}));

router.post('/uninstall', a(async (req, res) => {
  const purgeData = req.body.purgeData === true;
  const job = jobs.start('Remove MongoDB', async log => {
    await run('systemctl', ['disable', '--now', 'mongod']).catch(() => {});
    const pkgs = (await run('dpkg-query', ['-W', '-f=${Package}\n'])).split('\n').filter(p => p.startsWith('mongodb-'));
    if (pkgs.length) await stream('apt-get', ['purge', '-y', ...pkgs], log);
    if (purgeData) { await run('rm', ['-rf', '/var/lib/mongodb', '/var/log/mongodb']); log('Data deleted'); }
    else log('Data kept in /var/lib/mongodb');
    store.update(s => { if (purgeData) { delete s.settings.mongo; delete s.settings.mongoDbs; } });
  });
  res.json({ job: job.id });
}));

router.post('/:action(start|stop|restart)', a(async (req, res) => {
  await run('systemctl', [req.params.action, 'mongod']);
  res.json({ ok: true, status: await status() });
}));

// Create database + owner user
router.post('/databases', a(async (req, res) => {
  const db = name(req.body.name, 'database name');
  const user = name(req.body.user || db, 'username');
  const pass = req.body.password && String(req.body.password).length >= 8 ? String(req.body.password).slice(0, 128) : genPass();
  await mongo(`const d = db.getSiblingDB(${JSON.stringify(db)});
    if (!d.getCollectionNames().includes('_hostpanel')) d.createCollection('_hostpanel');
    if (d.getUser(${JSON.stringify(user)})) throw new Error('User already exists');
    d.createUser({ user: ${JSON.stringify(user)}, pwd: ${JSON.stringify(pass)}, roles: [{ role: 'dbOwner', db: ${JSON.stringify(db)} }] });
    return true;`);
  store.update(s => { s.settings.mongoDbs ||= {}; s.settings.mongoDbs[db] = { domain: req.body.domain || null, created: new Date().toISOString() }; });
  res.json({ ok: true, db, user, password: pass, uri: `mongodb://${user}:${encodeURIComponent(pass)}@127.0.0.1:27017/${db}?authSource=${db}` });
}));

router.post('/databases/:db/users', a(async (req, res) => {
  const db = name(req.params.db, 'database name');
  const user = name(req.body.user, 'username');
  const pass = req.body.password && String(req.body.password).length >= 8 ? String(req.body.password).slice(0, 128) : genPass();
  const role = req.body.readOnly ? 'read' : 'readWrite';
  await mongo(`const d = db.getSiblingDB(${JSON.stringify(db)});
    if (d.getUser(${JSON.stringify(user)})) d.changeUserPassword(${JSON.stringify(user)}, ${JSON.stringify(pass)});
    else d.createUser({ user: ${JSON.stringify(user)}, pwd: ${JSON.stringify(pass)}, roles: [{ role: ${JSON.stringify(role)}, db: ${JSON.stringify(db)} }] });
    return true;`);
  res.json({ ok: true, db, user, password: pass, uri: `mongodb://${user}:${encodeURIComponent(pass)}@127.0.0.1:27017/${db}?authSource=${db}` });
}));

router.delete('/databases/:db/users/:user', a(async (req, res) => {
  const db = name(req.params.db, 'database name');
  const user = name(req.params.user, 'username');
  await mongo(`db.getSiblingDB(${JSON.stringify(db)}).dropUser(${JSON.stringify(user)}); return true;`);
  res.json({ ok: true });
}));

router.delete('/databases/:db', a(async (req, res) => {
  const db = name(req.params.db, 'database name');
  await mongo(`const d = db.getSiblingDB(${JSON.stringify(db)}); d.dropAllUsers(); d.dropDatabase(); return true;`);
  store.update(s => { if (s.settings.mongoDbs) delete s.settings.mongoDbs[db]; });
  res.json({ ok: true });
}));

// Backup a database with mongodump (archive, gzip)
router.post('/databases/:db/backup', a(async (req, res) => {
  const db = name(req.params.db, 'database name');
  const dir = '/var/backups/hostpanel/_mongodb';
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${db}_${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}.archive.gz`);
  const job = jobs.start(`mongodump ${db}`, async log => {
    const pass = store.get().settings.mongo.adminPass;
    const cfg = path.join(os.tmpdir(), `hpmd-${crypto.randomBytes(4).toString('hex')}.yaml`);
    fs.writeFileSync(cfg, `uri: "mongodb://hpadmin:${encodeURIComponent(pass)}@127.0.0.1:27017/?authSource=admin"\n`, { mode: 0o600 });
    try { await stream('mongodump', [`--config=${cfg}`, `--db=${db}`, `--archive=${file}`, '--gzip'], log); }
    finally { fs.rmSync(cfg, { force: true }); }
    log(`Saved ${file}`);
  });
  res.json({ job: job.id });
}));

module.exports = router;
