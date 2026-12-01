// Git Version Control: list repositories under /var/www, show status/log, pull, checkout, clone.
const express = require('express');
const fs = require('fs');
const path = require('path');
const sys = require('../lib/system');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const { run, stream } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const git = (dir, args) => run('git', ['-c', 'safe.directory=*', '-C', dir, ...args], { timeout: 30000 });
const REL_RE = /^(?!.*\.\.)[A-Za-z0-9._\/-]{0,200}$/;
const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,100}$/;
const bad = m => { const e = new Error(m); e.status = 400; return e; };

function siteOfDir(dir) {
  const real = fs.realpathSync(dir);
  const rec = Object.values(store.get().domains).find(d => real === sys.siteRoot(d.domain) || real.startsWith(sys.siteRoot(d.domain) + '/'));
  if (!rec) throw bad('Repository must be inside a hosted domain');
  return { rec, dir: real };
}
function resolveRepo(domain, rel) {
  const rec = store.get().domains[domain];
  if (!rec) throw bad('Domain not found');
  rel = String(rel || '').replace(/^\/+|\/+$/g, '');
  if (!REL_RE.test(rel)) throw bad('Invalid folder');
  const dir = path.join(sys.siteRoot(domain), rel);
  if (!fs.existsSync(path.join(dir, '.git'))) throw bad('Not a git repository');
  return siteOfDir(dir);
}
const asSite = (rec, dir, args, log) => stream('runuser', ['-u', rec.user, '--', 'env', `HOME=${sys.siteRoot(rec.domain)}`, 'git', ...args], log, { cwd: dir });

router.get('/', a(async (req, res) => {
  const repos = [];
  for (const d of Object.values(store.get().domains)) {
    let found = '';
    try { found = await run('find', [sys.siteRoot(d.domain), '-maxdepth', '4', '-name', '.git', '-type', 'd', '-not', '-path', '*/node_modules/*']); } catch {}
    for (const g of found.split('\n').filter(Boolean)) {
      const dir = path.dirname(g);
      const info = { domain: d.domain, path: path.relative(sys.siteRoot(d.domain), dir) || '.', dir };
      try {
        info.branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
        info.remote = (await git(dir, ['remote', 'get-url', 'origin']).catch(() => '')).trim().replace(/\/\/[^@/]+@/, '//***@');
        const last = (await git(dir, ['log', '-1', '--format=%h|%s|%an|%cI']).catch(() => '')).trim().split('|');
        info.last = last[0] ? { hash: last[0], subject: last[1], author: last[2], date: last[3] } : null;
        info.dirty = (await git(dir, ['status', '--porcelain']).catch(() => '')).trim().split('\n').filter(Boolean).length;
      } catch (e) { info.error = e.message.split('\n')[0]; }
      repos.push(info);
    }
  }
  res.json({ repos, domains: Object.keys(store.get().domains).sort() });
}));

router.get('/log', a(async (req, res) => {
  const { dir } = resolveRepo(req.query.domain, req.query.path === '.' ? '' : req.query.path);
  const out = await git(dir, ['log', '-30', '--format=%h|%s|%an|%cI']);
  const branches = (await git(dir, ['branch', '-a', '--format=%(refname:short)'])).trim().split('\n').filter(Boolean);
  res.json({ commits: out.trim().split('\n').filter(Boolean).map(l => { const [hash, subject, author, date] = l.split('|'); return { hash, subject, author, date }; }), branches });
}));

router.post('/pull', a(async (req, res) => {
  const { rec, dir } = resolveRepo(req.body.domain, req.body.path === '.' ? '' : req.body.path);
  const job = jobs.start(`git pull — ${req.body.domain}/${req.body.path}`, log => asSite(rec, dir, ['pull', '--ff-only'], log));
  res.json({ job: job.id });
}));

router.post('/checkout', a(async (req, res) => {
  const { rec, dir } = resolveRepo(req.body.domain, req.body.path === '.' ? '' : req.body.path);
  const branch = String(req.body.branch || '').replace(/^origin\//, '');
  if (!BRANCH_RE.test(branch)) throw bad('Invalid branch');
  const job = jobs.start(`git checkout ${branch}`, async log => { await asSite(rec, dir, ['fetch', '--all'], log); await asSite(rec, dir, ['checkout', branch], log); });
  res.json({ job: job.id });
}));

// Clone is shared with the Applications page (routes/node.js /git) — this is a thin alias
router.post('/clone', a(async (req, res) => {
  const domain = String(req.body.domain || '');
  const rec = store.get().domains[domain];
  if (!rec) throw bad('Domain not found');
  const rel = String(req.body.path || '').replace(/^\/+|\/+$/g, '');
  if (!REL_RE.test(rel) || !rel) throw bad('Enter a folder, e.g. repos/myapp');
  const repo = String(req.body.repo || '').trim();
  if (!/^(https:\/\/[^\s'"]+|git@[A-Za-z0-9.-]+:[^\s'"]+)$/.test(repo)) throw bad('Repository must be an https:// or git@ URL');
  const branch = BRANCH_RE.test(req.body.branch || '') ? req.body.branch : null;
  const dir = path.join(sys.siteRoot(domain), rel);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw bad('Folder is not empty');
  const job = jobs.start(`git clone → ${domain}/${rel}`, async log => {
    fs.mkdirSync(dir, { recursive: true });
    await run('chown', ['-R', `${rec.user}:www-data`, path.join(sys.siteRoot(domain), rel.split('/')[0])]);
    await asSite(rec, dir, ['clone', ...(branch ? ['--branch', branch] : []), repo, '.'], log);
  });
  res.json({ job: job.id });
}));

module.exports = router;
