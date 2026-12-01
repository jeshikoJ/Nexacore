// Metrics: Visitors, Errors, Bandwidth, Raw Access, GoAccess report (cPanel "Awstats"), Resource Usage.
const express = require('express');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const v = require('../lib/validate');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const { run } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const LOG_DIR = '/var/log/nginx';
const REPORT_DIR = '/var/lib/hostpanel/reports';
// combined: ip - user [time] "req" status bytes "ref" "ua"
const LINE_RE = /^(\S+) \S+ \S+ \[([^\]]+)\] "([^"]*)" (\d{3}) (\d+|-) "([^"]*)" "([^"]*)"/;
const MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
const cache = new Map();

function domainOr404(d) {
  d = v.domain(d);
  if (!store.get().domains[d]) { const e = new Error('Domain not found'); e.status = 404; throw e; }
  return d;
}
const logFiles = (d, type = 'access') => {
  const base = `${d}.${type}.log`;
  return fs.readdirSync(LOG_DIR).filter(f => f === base || f.startsWith(base + '.'))
    .sort((x, y) => (Number(x.split('.log.')[1]?.split('.')[0]) || 0) - (Number(y.split('.log.')[1]?.split('.')[0]) || 0))
    .map(f => path.join(LOG_DIR, f));
};
function parse(line) {
  const m = LINE_RE.exec(line);
  if (!m) return null;
  const [, ip, time, req, status, bytes, ref, ua] = m;
  const [method, url] = req.split(' ');
  const [dd, mon, rest] = time.split('/');
  return { ip, time, day: `${rest.slice(0, 4)}-${MONTHS[mon]}-${dd}`, method, url, status: Number(status), bytes: bytes === '-' ? 0 : Number(bytes), ref, ua };
}
async function eachLine(file, fn) {
  const input = file.endsWith('.gz') ? fs.createReadStream(file).pipe(zlib.createGunzip()) : fs.createReadStream(file);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) fn(line);
}

// Latest visitors (tail of the current access log)
router.get('/:domain/visitors', a(async (req, res) => {
  const d = domainOr404(req.params.domain);
  const file = path.join(LOG_DIR, `${d}.access.log`);
  const raw = fs.existsSync(file) ? await run('tail', ['-n', '1000', file]) : '';
  const hits = raw.split('\n').map(parse).filter(Boolean).reverse();
  res.json({ hits: hits.slice(0, 1000) });
}));

router.get('/:domain/errors', a(async (req, res) => {
  const d = domainOr404(req.params.domain);
  const file = path.join(LOG_DIR, `${d}.error.log`);
  res.json({ lines: fs.existsSync(file) ? (await run('tail', ['-n', '300', file])).split('\n').filter(Boolean).reverse() : [] });
}));

// Bandwidth + hits + unique visitors per day, from all rotated logs (cached 10 min)
router.get('/:domain/bandwidth', a(async (req, res) => {
  const d = domainOr404(req.params.domain);
  const hit = cache.get(d);
  if (hit && Date.now() - hit.at < 600000) return res.json(hit.data);
  const days = {}, ips = {}, pages = {}, codes = {}, refs = {};
  for (const f of logFiles(d).slice(0, 15)) {
    await eachLine(f, line => {
      const r = parse(line);
      if (!r) return;
      const x = (days[r.day] ||= { day: r.day, bytes: 0, hits: 0, visitors: 0 });
      x.bytes += r.bytes; x.hits++;
      (ips[r.day] ||= new Set()).add(r.ip);
      codes[r.status] = (codes[r.status] || 0) + 1;
      if (r.status < 400 && r.url && !/\.(css|js|png|jpe?g|gif|svg|webp|ico|woff2?)(\?|$)/i.test(r.url)) pages[r.url] = (pages[r.url] || 0) + 1;
      if (r.ref && r.ref !== '-' && !r.ref.includes(d)) { try { const h = new URL(r.ref).host; refs[h] = (refs[h] || 0) + 1; } catch {} }
    });
  }
  for (const k of Object.keys(days)) days[k].visitors = ips[k].size;
  const top = o => Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, 15).map(([k, n]) => ({ k, n }));
  const data = { days: Object.values(days).sort((x, y) => x.day.localeCompare(y.day)), codes, topPages: top(pages), topRefs: top(refs) };
  cache.set(d, { at: Date.now(), data });
  res.json(data);
}));

// Raw access logs (download)
router.get('/:domain/raw', a(async (req, res) => {
  const d = domainOr404(req.params.domain);
  res.json({ files: logFiles(d, 'access').concat(logFiles(d, 'error')).map(f => ({ name: path.basename(f), size: fs.statSync(f).size, mtime: fs.statSync(f).mtime })) });
}));
router.get('/:domain/raw/:file', a(async (req, res) => {
  const d = domainOr404(req.params.domain);
  const name = String(req.params.file);
  if (!new RegExp(`^${d.replace(/\./g, '\\.')}\\.(access|error)\\.log(\\.\\d+(\\.gz)?)?$`).test(name)) return res.status(400).json({ error: 'Invalid file' });
  res.download(path.join(LOG_DIR, name), name);
}));

// GoAccess HTML report (visual stats, like Awstats)
router.post('/:domain/report', a(async (req, res) => {
  const d = domainOr404(req.params.domain);
  if (!fs.existsSync('/usr/bin/goaccess')) return res.status(400).json({ error: 'GoAccess is not installed. Re-run install.sh.' });
  fs.mkdirSync(REPORT_DIR, { recursive: true, mode: 0o700 });
  const files = logFiles(d);
  if (!files.length) return res.status(400).json({ error: 'No access logs yet' });
  const job = jobs.start(`GoAccess report — ${d}`, async log => {
    const out = path.join(REPORT_DIR, `${d}.html`);
    await run('sh', ['-c', 'zcat -f "$@" | goaccess - --log-format=COMBINED --no-global-config -o "$OUT" 2>&1', 'sh', ...files], { env: { ...process.env, OUT: out }, timeout: 900000 });
    log(`Report generated from ${files.length} log file(s)`);
  });
  res.json({ job: job.id });
}));
router.get('/:domain/report', a(async (req, res) => {
  const d = domainOr404(req.params.domain);
  const f = path.join(REPORT_DIR, `${d}.html`);
  if (!fs.existsSync(f)) return res.status(404).send('No report yet — click "Generate report" in the panel.');
  res.sendFile(f);
}));

// Resource usage per site (CPU / memory / processes by site user)
router.get('/resources/all', a(async (req, res) => {
  const out = await run('ps', ['-eo', 'user:32,pcpu,rss,comm', '--no-headers']);
  const byUser = {};
  for (const l of out.split('\n')) {
    const m = l.trim().match(/^(\S+)\s+([\d.]+)\s+(\d+)\s+(.+)$/);
    if (!m) continue;
    const u = (byUser[m[1]] ||= { cpu: 0, rssKB: 0, procs: 0, cmds: new Set() });
    u.cpu += Number(m[2]); u.rssKB += Number(m[3]); u.procs++; u.cmds.add(m[4]);
  }
  const sites = Object.values(store.get().domains).map(d => {
    const u = byUser[d.user] || { cpu: 0, rssKB: 0, procs: 0, cmds: new Set() };
    return { domain: d.domain, user: d.user, cpu: +u.cpu.toFixed(1), memory: u.rssKB * 1024, processes: u.procs, commands: [...u.cmds].slice(0, 6) };
  }).sort((x, y) => y.memory - x.memory);
  const services = ['root', 'mysql', 'www-data', 'mongodb', 'postgres', 'bind', 'postfix', 'dovecot', 'vmail', 'opendkim', 'ftp']
    .filter(u => byUser[u]).map(u => ({ user: u, cpu: +byUser[u].cpu.toFixed(1), memory: byUser[u].rssKB * 1024, processes: byUser[u].procs }));
  res.json({ sites, services });
}));

module.exports = router;
