// Node.js apps: one systemd unit per domain, running as the site's Linux user, proxied by Nginx.
const fs = require('fs');
const path = require('path');
const { run } = require('./exec');
const sys = require('./system');
const store = require('./store');

const N_DIR = '/usr/local/n/versions/node';
const ENV_DIR = '/etc/hostpanel/node-env';
const unitName = d => `hp-node-${d}`;
const unitFile = d => `/etc/systemd/system/${unitName(d)}.service`;

function versions() {
  const list = [];
  try { for (const v of fs.readdirSync(N_DIR)) if (fs.existsSync(path.join(N_DIR, v, 'bin', 'node'))) list.push(v); } catch {}
  return list.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}
// Resolve "20" or "20.18.1" to an installed full version's bin dir
function binDir(ver) {
  const all = versions();
  const full = all.find(v => v === ver) || all.find(v => v.split('.')[0] === String(ver).split('.')[0]);
  if (full) return path.join(N_DIR, full, 'bin');
  return '/usr/bin';                                     // system node
}

function usedPorts() {
  return new Set(Object.values(store.get().domains).map(d => d.node?.port).filter(Boolean));
}
function freePort() {
  const used = usedPorts();
  for (let p = 3100; p < 3999; p++) if (!used.has(p) && p !== Number(process.env.PORT)) return p;
  throw new Error('No free ports');
}

const appDir = (d, cfg) => path.join(sys.siteRoot(d), cfg.dir || 'app');

function envFileContent(cfg) {
  const env = { NODE_ENV: 'production', ...(cfg.env || {}), PORT: String(cfg.port) };
  return Object.entries(env).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]/g, '')}`).join('\n') + '\n';
}

// PATH for an app's runtime: Node version bin, Python venv, Ruby bundler bins
function runtimePath(domain, cfg) {
  const dir = appDir(domain, cfg);
  if (cfg.runtime === 'python') return `${dir}/venv/bin:/usr/local/bin:/usr/bin:/bin`;
  if (cfg.runtime === 'ruby') return `${dir}/bin:/usr/local/bin:/usr/bin:/bin`;
  return `${binDir(cfg.version)}:/usr/local/bin:/usr/bin:/bin`;
}

async function writeUnit(domain) {
  const rec = store.get().domains[domain];
  const cfg = rec.node;
  const bin = binDir(cfg.version);
  fs.mkdirSync(ENV_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(ENV_DIR, `${domain}.env`), envFileContent(cfg), { mode: 0o600 });
  let exec;
  if (cfg.runtime === 'python' || cfg.runtime === 'ruby') {
    // command was validated in routes/node.js; /usr/bin/env resolves it through the app's PATH
    exec = `/usr/bin/env ${cfg.command}`;
  } else {
    exec = cfg.mode === 'npm'
      ? `${bin}/npm run ${cfg.script || 'start'}`
      : `${bin}/node ${path.join(appDir(domain, cfg), cfg.startup || 'server.js')}`;
  }
  fs.writeFileSync(unitFile(domain), `[Unit]
Description=HostPanel ${cfg.runtime || 'node'} app ${domain}
After=network.target

[Service]
Type=simple
User=${rec.user}
Group=${rec.user}
WorkingDirectory=${appDir(domain, cfg)}
Environment=PATH=${runtimePath(domain, cfg)}
Environment=HOME=${sys.siteRoot(domain)}
Environment=BUNDLE_PATH=vendor/bundle
Environment=PYTHONUNBUFFERED=1
EnvironmentFile=${ENV_DIR}/${domain}.env
ExecStart=${exec}
Restart=always
RestartSec=3
StandardOutput=journal
StandardError=journal
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
MemoryMax=${cfg.memoryMax || 1024}M

[Install]
WantedBy=multi-user.target
`);
  await run('systemctl', ['daemon-reload']);
}

const ctl = (action, d) => run('systemctl', [action, unitName(d)]);
async function status(d) {
  try { return (await run('systemctl', ['is-active', unitName(d)])).trim(); } catch (e) { return 'inactive'; }
}
async function logs(d, n = 200) {
  try { return await run('journalctl', ['-u', unitName(d), '-n', String(n), '--no-pager', '-o', 'short-iso']); } catch (e) { return e.message; }
}

async function removeApp(d) {
  await run('systemctl', ['disable', '--now', unitName(d)]).catch(() => {});
  if (fs.existsSync(unitFile(d))) fs.unlinkSync(unitFile(d));
  const env = path.join(ENV_DIR, `${d}.env`);
  if (fs.existsSync(env)) fs.unlinkSync(env);
  await run('systemctl', ['daemon-reload']).catch(() => {});
}

module.exports = { versions, binDir, freePort, appDir, writeUnit, ctl, status, logs, removeApp, unitName, runtimePath };
