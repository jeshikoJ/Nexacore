// FTP accounts (Pure-FTPd, virtual users in PureDB). Each account is chrooted to a folder inside
// /var/www/<domain> and writes files as that site's Linux user.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const v = require('../lib/validate');
const sys = require('../lib/system');
const store = require('../lib/store');
const { run, runInput } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const PASSWD = '/etc/pure-ftpd/pureftpd.passwd';
const PDB = '/etc/pure-ftpd/pureftpd.pdb';
const LOCAL_RE = /^[a-z0-9][a-z0-9._-]{0,30}$/;
const REL_RE = /^(?!.*\.\.)[A-Za-z0-9._\/-]{0,200}$/;
const genPass = () => crypto.randomBytes(15).toString('base64').replace(/[+/=]/g, '').slice(0, 16);
const installed = () => fs.existsSync('/usr/sbin/pure-ftpd') || fs.existsSync('/usr/sbin/pure-ftpd-wrapper');
const F = () => store.get().ftp || {};

async function ids(user) {
  return { uid: (await run('id', ['-u', user])).trim(), gid: (await run('id', ['-g', user])).trim() };
}

// Regenerate the passwd file + PureDB from the store
async function apply() {
  const lines = [];
  for (const [login, acc] of Object.entries(F())) {
    const rec = store.get().domains[acc.domain];
    if (!rec) continue;
    const { uid, gid } = await ids(rec.user);
    const home = path.join(sys.siteRoot(acc.domain), acc.dir || '');
    const quota = acc.quotaMB ? String(acc.quotaMB * 1024 * 1024) : '';
    // login:hash:uid:gid:gecos:home/./:ul_bw:dl_bw:ul_ratio:dl_ratio:max_conn:files_quota:size_quota:auth_local:refused_local:auth_client:refused_client:time
    lines.push([login, acc.hash, uid, gid, '', home + '/./', '', '', '', '', '', '', quota, '', '', '', '', ''].join(':'));
  }
  fs.writeFileSync(PASSWD + '.tmp', lines.join('\n') + (lines.length ? '\n' : ''), { mode: 0o600 });
  fs.renameSync(PASSWD + '.tmp', PASSWD);
  await run('pure-pw', ['mkdb', PDB, '-f', PASSWD]);
}

router.get('/', a(async (req, res) => {
  let status = 'not installed';
  if (installed()) { try { status = (await run('systemctl', ['is-active', 'pure-ftpd'])).trim(); } catch { status = 'inactive'; } }
  const accounts = await Promise.all(Object.entries(F()).sort().map(async ([login, acc]) => {
    let used = 0;
    try { used = Number((await run('du', ['-sb', path.join(sys.siteRoot(acc.domain), acc.dir || '')])).split('\t')[0]) || 0; } catch {}
    return { login, domain: acc.domain, dir: acc.dir, quotaMB: acc.quotaMB || 0, used, created: acc.created };
  }));
  res.json({ status, host: process.env.SERVER_IP, accounts, domains: Object.keys(store.get().domains).sort(),
    settings: { port: 21, passive: '30000-30100', tls: 'Explicit FTP over TLS (FTPES) supported' } });
}));

router.post('/', a(async (req, res) => {
  if (!installed()) return res.status(400).json({ error: 'Pure-FTPd is not installed. Re-run install.sh.' });
  const domain = v.domain(req.body.domain);
  if (!store.get().domains[domain]) return res.status(404).json({ error: 'Domain not found' });
  const local = String(req.body.user || '').trim().toLowerCase();
  if (!LOCAL_RE.test(local)) return res.status(400).json({ error: 'Username: a-z, 0-9, . _ - (max 31)' });
  const login = `${local}@${domain}`;
  if (F()[login]) return res.status(409).json({ error: 'Account exists' });
  const dir = String(req.body.dir ?? 'public_html').trim().replace(/^\/+|\/+$/g, '');
  if (!REL_RE.test(dir)) return res.status(400).json({ error: 'Invalid directory' });
  const full = path.join(sys.siteRoot(domain), dir);
  if (!fs.existsSync(full)) { fs.mkdirSync(full, { recursive: true }); await run('chown', ['-R', `${store.get().domains[domain].user}:www-data`, full]); }
  const pass = req.body.password ? v.password(req.body.password) : genPass();
  const hash = (await runInput('openssl', ['passwd', '-6', '-stdin'], pass + '\n')).trim();
  const quotaMB = Math.max(0, Math.min(1024 * 1024, Number(req.body.quotaMB) || 0));
  store.update(s => { s.ftp ||= {}; s.ftp[login] = { domain, dir, hash, quotaMB, created: new Date().toISOString() }; });
  await apply();
  res.json({ ok: true, login, password: pass, host: process.env.SERVER_IP, port: 21, dir: full });
}));

router.post('/:login/password', a(async (req, res) => {
  const login = String(req.params.login).toLowerCase();
  if (!F()[login]) return res.status(404).json({ error: 'Not found' });
  const pass = req.body.password ? v.password(req.body.password) : genPass();
  const hash = (await runInput('openssl', ['passwd', '-6', '-stdin'], pass + '\n')).trim();
  store.update(s => { s.ftp[login].hash = hash; });
  await apply();
  res.json({ ok: true, login, password: pass });
}));

router.post('/:login/quota', a(async (req, res) => {
  const login = String(req.params.login).toLowerCase();
  if (!F()[login]) return res.status(404).json({ error: 'Not found' });
  store.update(s => { s.ftp[login].quotaMB = Math.max(0, Math.min(1024 * 1024, Number(req.body.quotaMB) || 0)); });
  await apply();
  res.json({ ok: true });
}));

router.delete('/:login', a(async (req, res) => {
  const login = String(req.params.login).toLowerCase();
  store.update(s => { if (s.ftp) delete s.ftp[login]; });
  await apply();
  res.json({ ok: true });
}));

router.apply = apply;
module.exports = router;
