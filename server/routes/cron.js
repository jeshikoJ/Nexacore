// Cron jobs, run as a site's Linux user (or root). The panel owns each user's crontab.
const express = require('express');
const crypto = require('crypto');
const store = require('../lib/store');
const { run, runInput } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const FIELD_RE = /^[0-9*\/,-]{1,40}$/;
const SPECIAL = ['@reboot', '@hourly', '@daily', '@weekly', '@monthly', '@yearly'];
const EMAIL_RE = /^[^\s@'"`;\\]+@[^\s@'"`;\\]+\.[a-z]{2,}$/i;

function owners() {
  const map = { root: 'root (server)' };
  for (const d of Object.values(store.get().domains)) map[d.user] = d.domain;
  return map;
}
function bad(m) { const e = new Error(m); e.status = 400; return e; }

function schedule(s) {
  s = String(s || '').trim().replace(/\s+/g, ' ');
  if (SPECIAL.includes(s)) return s;
  const parts = s.split(' ');
  if (parts.length !== 5 || !parts.every(p => FIELD_RE.test(p))) throw bad('Schedule must be 5 fields (e.g. */5 * * * *) or @daily, @hourly, @reboot…');
  return s;
}

async function apply(user) {
  const jobs = (store.get().cron?.jobs || []).filter(j => j.user === user);
  const mail = store.get().cron?.email || '';
  const lines = ['# Managed by HostPanel — edits made outside the panel are overwritten', `MAILTO="${mail}"`, 'SHELL=/bin/bash', 'PATH=/usr/local/bin:/usr/bin:/bin', ''];
  for (const j of jobs) lines.push(`${j.enabled ? '' : '# '}${j.schedule} ${j.command}`);
  await runInput('crontab', ['-u', user, '-'], lines.join('\n') + '\n');
}

router.get('/', a(async (req, res) => {
  const map = owners();
  res.json({ jobs: (store.get().cron?.jobs || []).map(j => ({ ...j, label: map[j.user] || j.user })), owners: map, email: store.get().cron?.email || '',
    presets: [['Every minute', '* * * * *'], ['Every 5 minutes', '*/5 * * * *'], ['Every 15 minutes', '*/15 * * * *'], ['Hourly', '0 * * * *'],
      ['Twice a day', '0 0,12 * * *'], ['Daily at 2:00', '0 2 * * *'], ['Weekly (Sunday)', '0 3 * * 0'], ['Monthly', '0 4 1 * *']] });
}));

router.post('/email', a(async (req, res) => {
  const email = String(req.body.email || '').trim();
  if (email && !EMAIL_RE.test(email)) throw bad('Invalid email');
  store.update(s => { s.cron ||= { jobs: [] }; s.cron.email = email; });
  for (const u of new Set((store.get().cron.jobs || []).map(j => j.user))) await apply(u);
  res.json({ ok: true });
}));

function readJob(body) {
  const user = String(body.user || '');
  if (!owners()[user]) throw bad('Unknown user');
  const command = String(body.command || '').trim();
  if (!command || command.length > 1000 || /[\r\n]/.test(command)) throw bad('Command must be one line (max 1000 chars)');
  return { user, schedule: schedule(body.schedule), command, enabled: body.enabled !== false, note: String(body.note || '').replace(/[\r\n]/g, '').slice(0, 80) };
}

router.post('/', a(async (req, res) => {
  const job = { id: crypto.randomBytes(4).toString('hex'), ...readJob(req.body), created: new Date().toISOString() };
  store.update(s => { s.cron ||= { jobs: [] }; s.cron.jobs.push(job); });
  await apply(job.user);
  res.json({ ok: true, job });
}));

router.put('/:id', a(async (req, res) => {
  const old = (store.get().cron?.jobs || []).find(j => j.id === req.params.id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  const job = { ...old, ...readJob({ ...old, ...req.body }) };
  store.update(s => { s.cron.jobs = s.cron.jobs.map(j => (j.id === job.id ? job : j)); });
  await apply(job.user);
  if (old.user !== job.user) await apply(old.user);
  res.json({ ok: true, job });
}));

router.delete('/:id', a(async (req, res) => {
  const old = (store.get().cron?.jobs || []).find(j => j.id === req.params.id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  store.update(s => { s.cron.jobs = s.cron.jobs.filter(j => j.id !== old.id); });
  await apply(old.user);
  res.json({ ok: true });
}));

// Run a job now (as its user) and return the output
router.post('/:id/run', a(async (req, res) => {
  const job = (store.get().cron?.jobs || []).find(j => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Not found' });
  const args = job.user === 'root' ? ['-c', job.command] : null;
  let out;
  try {
    out = job.user === 'root'
      ? await run('bash', args, { timeout: 120000 })
      : await run('runuser', ['-u', job.user, '--', 'bash', '-c', job.command], { timeout: 120000 });
  } catch (e) { out = e.message; }
  res.json({ output: out.slice(-20000) });
}));

module.exports = router;
