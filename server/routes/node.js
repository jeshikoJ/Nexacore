// Node.js apps + static/React sites + Node version manager (n) + Git deploy.
const express = require('express');
const fs = require('fs');
const path = require('path');
const v = require('../lib/validate');
const sys = require('../lib/system');
const site = require('../lib/site');
const app = require('../lib/nodeapp');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const { run, stream } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const REL_RE = /^(?!.*\.\.)[A-Za-z0-9._/-]{1,120}$/;
const SCRIPT_RE = /^[A-Za-z0-9:._-]{1,40}$/;
const CMD_RE = /^[A-Za-z0-9 ._:\/=,@%${}+-]{1,300}$/;
const ENV_KEY_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
const rel = (p, label) => { p = String(p || '').trim().replace(/^\/+|\/+$/g, ''); if (!REL_RE.test(p)) throw new v.BadInput(`Invalid ${label}`); return p; };

function getSite(d) {
  const rec = store.get().domains[d];
  if (!rec) { const e = new Error('Domain not found'); e.status = 404; throw e; }
  return rec;
}
// run a command as the site user inside a directory, streaming output to a job log
const asSite = (rec, dir, bin, cmd, args, log) =>
  stream('runuser', ['-u', rec.user, '--', 'env', `PATH=${bin}:/usr/local/bin:/usr/bin:/bin`, `HOME=${sys.siteRoot(rec.domain)}`, cmd, ...args], log, { cwd: dir });

router.get('/', a(async (req, res) => {
  const sites = await Promise.all(Object.values(store.get().domains).sort((x, y) => x.domain.localeCompare(y.domain)).map(async d => ({
    domain: d.domain, type: d.type || 'php', ssl: sys.hasCert(d.domain), node: d.node || null, staticDir: d.staticDir || null,
    status: d.type === 'node' ? await app.status(d.domain) : null,
  })));
  res.json({ sites, versions: app.versions(), systemNode: (await run('node', ['-v']).catch(() => '')).trim() });
}));

// Create / update a Node.js app on a domain
router.post('/apps', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = getSite(domain);
  if (rec.wordpress) return res.status(400).json({ error: 'WordPress is installed on this domain. Use another domain or subdomain.' });
  const runtime = ['python', 'ruby'].includes(req.body.runtime) ? req.body.runtime : 'node';
  const mode = req.body.mode === 'npm' ? 'npm' : 'file';
  const cfg = {
    ...(rec.node || {}),
    runtime,
    dir: rel(req.body.dir || 'app', 'app folder'),
    port: rec.node?.port || app.freePort(),
    memoryMax: Math.min(8192, Math.max(128, Number(req.body.memoryMax) || 1024)),
  };
  if (runtime === 'node') {
    Object.assign(cfg, {
      mode,
      startup: mode === 'file' ? rel(req.body.startup || 'server.js', 'startup file') : undefined,
      script: mode === 'npm' ? (SCRIPT_RE.test(req.body.script || 'start') ? (req.body.script || 'start') : 'start') : undefined,
      version: String(req.body.version || '').replace(/[^0-9.]/g, '') || 'system',
      command: undefined,
    });
  } else {
    const def = runtime === 'python' ? 'python3 app.py' : 'ruby app.rb';
    const command = String(req.body.command || def).trim().replace(/\s+/g, ' ');
    if (!CMD_RE.test(command)) throw new v.BadInput('Start command: letters, numbers, spaces and . _ - : / = , @ % ${} + only');
    Object.assign(cfg, { command, mode: undefined, startup: undefined, script: undefined, version: undefined });
  }
  const dir = path.join(sys.siteRoot(domain), cfg.dir);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    const samples = {
      node: [cfg.startup, `const http = require('http');
const port = process.env.PORT || 3000;
http.createServer((req, res) => { res.writeHead(200, {'Content-Type': 'text/html'}); res.end('<h1>${domain}</h1><p>Node.js app is running. Replace ${cfg.startup} with your app.</p>'); })
  .listen(port, '127.0.0.1', () => console.log('Listening on ' + port));
`],
      python: ['app.py', `import os
from http.server import BaseHTTPRequestHandler, HTTPServer

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header('Content-Type', 'text/html'); self.end_headers()
        self.wfile.write(b'<h1>${domain}</h1><p>Python app is running. Replace app.py (e.g. Flask/Django with gunicorn).</p>')

port = int(os.environ.get('PORT', 8000))
print(f'Listening on {port}', flush=True)
HTTPServer(('127.0.0.1', port), H).serve_forever()
`],
      ruby: ['app.rb', `require 'socket'
port = (ENV['PORT'] || 3000).to_i
server = TCPServer.new('127.0.0.1', port)
puts "Listening on #{port}"; $stdout.flush
loop do
  c = server.accept
  c.gets
  body = '<h1>${domain}</h1><p>Ruby app is running. Replace app.rb (e.g. Rails/Sinatra with puma).</p>'
  c.print "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n#{body}"
  c.close
end
`],
    };
    const [file, content] = samples[runtime];
    if (file && (runtime !== 'node' || mode === 'file')) fs.writeFileSync(path.join(dir, file), content);
    await run('chown', ['-R', `${rec.user}:www-data`, dir]);
  }
  store.update(s => { s.domains[domain].node = cfg; s.domains[domain].type = 'node'; });
  await app.writeUnit(domain);
  await run('systemctl', ['enable', app.unitName(domain)]);
  await app.ctl('restart', domain);
  await site.rebuildVhost(domain);
  res.json({ ok: true, port: cfg.port, dir });
}));

router.post('/apps/:domain/:action(start|stop|restart)', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const rec = getSite(domain);
  if (rec.type !== 'node') return res.status(400).json({ error: 'Not a Node.js app' });
  await app.ctl(req.params.action, domain);
  res.json({ ok: true, status: await app.status(domain) });
}));

router.get('/apps/:domain/logs', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  getSite(domain);
  res.json({ lines: await app.logs(domain) });
}));

router.post('/apps/:domain/env', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const rec = getSite(domain);
  if (!rec.node) return res.status(400).json({ error: 'Not a Node.js app' });
  const env = {};
  for (const [k, val] of Object.entries(req.body.env || {})) {
    if (!ENV_KEY_RE.test(k)) return res.status(400).json({ error: `Invalid variable name ${k}` });
    if (k === 'PORT') continue;
    env[k] = String(val).slice(0, 4000);
  }
  store.update(s => { s.domains[domain].node.env = env; });
  await app.writeUnit(domain);
  await app.ctl('restart', domain);
  res.json({ ok: true });
}));

// npm install / npm run <script>
router.post('/apps/:domain/npm', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const rec = getSite(domain);
  const dir = path.join(sys.siteRoot(domain), rel(req.body.dir || rec.node?.dir || 'app', 'folder'));
  if (!fs.existsSync(path.join(dir, 'package.json'))) return res.status(400).json({ error: `No package.json in ${dir}` });
  const what = req.body.command === 'install' ? ['install'] : ['run', SCRIPT_RE.test(req.body.script) ? req.body.script : 'build'];
  const bin = app.binDir(req.body.version || rec.node?.version || 'system');
  const job = jobs.start(`npm ${what.join(' ')} — ${domain}`, async log => {
    await asSite(rec, dir, bin, 'npm', what, log);
    if (rec.type === 'node' && req.body.restart !== false) { await app.ctl('restart', domain); log('App restarted'); }
  });
  res.json({ job: job.id });
}));

// Install dependencies: Python venv + pip, Ruby bundler
router.post('/apps/:domain/deps', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const rec = getSite(domain);
  const cfg = rec.node;
  if (!cfg || !['python', 'ruby'].includes(cfg.runtime)) return res.status(400).json({ error: 'Not a Python or Ruby app' });
  const dir = path.join(sys.siteRoot(domain), cfg.dir);
  const P = app.runtimePath(domain, cfg);
  const job = jobs.start(`Install dependencies — ${domain}`, async log => {
    const sh = (cmd, args) => stream('runuser', ['-u', rec.user, '--', 'env', `PATH=${P}`, `HOME=${sys.siteRoot(domain)}`, 'BUNDLE_PATH=vendor/bundle', cmd, ...args], log, { cwd: dir });
    if (cfg.runtime === 'python') {
      if (!fs.existsSync(path.join(dir, 'venv'))) { log('Creating virtualenv'); await sh('/usr/bin/python3', ['-m', 'venv', 'venv']); }
      await sh(path.join(dir, 'venv/bin/pip'), ['install', '--upgrade', 'pip']);
      if (fs.existsSync(path.join(dir, 'requirements.txt'))) await sh(path.join(dir, 'venv/bin/pip'), ['install', '-r', 'requirements.txt']);
      else log('No requirements.txt — skipped');
    } else {
      if (!fs.existsSync(path.join(dir, 'Gemfile'))) { log('No Gemfile — skipped'); return; }
      await sh('bundle', ['config', 'set', '--local', 'path', 'vendor/bundle']);
      await sh('bundle', ['install']);
    }
    await app.ctl('restart', domain); log('App restarted');
  });
  res.json({ job: job.id });
}));

// Git clone / pull into a folder
router.post('/git', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = getSite(domain);
  const dir = path.join(sys.siteRoot(domain), rel(req.body.dir || 'app', 'folder'));
  const repo = String(req.body.repo || '').trim();
  const branch = /^[A-Za-z0-9._/-]{1,100}$/.test(req.body.branch || '') ? req.body.branch : 'main';
  if (repo && !/^(https:\/\/[^\s'"]+|git@[A-Za-z0-9.-]+:[^\s'"]+)$/.test(repo)) return res.status(400).json({ error: 'Repository must be an https:// or git@ URL' });
  const job = jobs.start(`Git deploy — ${domain}`, async log => {
    const bin = app.binDir(rec.node?.version || 'system');
    if (fs.existsSync(path.join(dir, '.git'))) {
      await asSite(rec, dir, bin, 'git', ['pull', '--ff-only'], log);
    } else {
      if (!repo) throw new Error('Enter a repository URL for the first deploy');
      if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} is not empty`);
      fs.mkdirSync(dir, { recursive: true });
      await run('chown', [`${rec.user}:www-data`, dir]);
      await asSite(rec, dir, bin, 'git', ['clone', '--branch', branch, '--depth', '1', repo, '.'], log);
    }
    if (fs.existsSync(path.join(dir, 'package.json')) && req.body.npmInstall !== false) await asSite(rec, dir, bin, 'npm', ['install'], log);
    if (req.body.build && fs.existsSync(path.join(dir, 'package.json'))) await asSite(rec, dir, bin, 'npm', ['run', 'build'], log);
    if (rec.type === 'node') { await app.ctl('restart', domain); log('App restarted'); }
  });
  res.json({ job: job.id });
}));

// Serve a static folder (React/Vue/Angular build) with SPA fallback
router.post('/static', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = getSite(domain);
  const dir = rel(req.body.dir || 'app/dist', 'build folder');
  if (rec.type === 'node') await app.removeApp(domain);
  store.update(s => { s.domains[domain].type = 'static'; s.domains[domain].staticDir = dir; });
  await site.rebuildVhost(domain);
  const exists = fs.existsSync(path.join(sys.siteRoot(domain), dir, 'index.html'));
  res.json({ ok: true, warning: exists ? null : `No index.html in ${dir} yet — run your build first.` });
}));

// Back to normal PHP hosting
router.post('/reset', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const rec = getSite(domain);
  if (rec.type === 'node') await app.removeApp(domain);
  store.update(s => { s.domains[domain].type = 'php'; delete s.domains[domain].node; delete s.domains[domain].staticDir; });
  await site.rebuildVhost(domain);
  res.json({ ok: true });
}));

// Node versions via `n`
router.post('/versions', a(async (req, res) => {
  const ver = String(req.body.version || '').trim();
  if (!/^(\d{1,2}(\.\d+){0,2}|lts|latest)$/.test(ver)) return res.status(400).json({ error: 'Enter a version like 22, 20.18.1 or lts' });
  // `n download` fetches a version without switching the system's active node
  const job = jobs.start(`Install Node.js ${ver}`, log => stream('sh', ['-c', 'n download "$1" || n install "$1"', 'sh', ver], log, { env: { N_PREFIX: '/usr/local' } }));
  res.json({ job: job.id });
}));

router.delete('/versions/:ver', a(async (req, res) => {
  const ver = String(req.params.ver);
  if (!/^\d+\.\d+\.\d+$/.test(ver)) return res.status(400).json({ error: 'Invalid version' });
  const used = Object.values(store.get().domains).filter(d => d.node && app.binDir(d.node.version).includes(`/${ver}/`)).map(d => d.domain);
  if (used.length) return res.status(400).json({ error: `Used by ${used.join(', ')}` });
  await run('n', ['rm', ver], { env: { ...process.env, N_PREFIX: '/usr/local' } });
  res.json({ ok: true });
}));

module.exports = router;
