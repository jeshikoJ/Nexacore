// Background job runner for long tasks (apt installs, WordPress install, backups).
const crypto = require('crypto');
const jobs = new Map();
const MAX_JOBS = 100;

function start(title, fn) {
  const id = crypto.randomBytes(6).toString('hex');
  const job = { id, title, status: 'running', log: [], started: Date.now(), ended: null, result: null };
  jobs.set(id, job);
  if (jobs.size > MAX_JOBS) jobs.delete(jobs.keys().next().value);
  const log = line => { job.log.push(String(line)); if (job.log.length > 2000) job.log.shift(); };
  Promise.resolve()
    .then(() => fn(log))
    .then(r => { job.status = 'done'; job.result = r ?? null; log('✔ Completed'); })
    .catch(e => { job.status = 'failed'; log('✖ ' + e.message); console.error(`[job ${title}]`, e); })
    .finally(() => { job.ended = Date.now(); });
  return job;
}

const get = id => jobs.get(id);
const list = () => [...jobs.values()].reverse().map(({ log, ...j }) => ({ ...j, last: log[log.length - 1] || '' }));

module.exports = { start, get, list };
