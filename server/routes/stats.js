// Performance dashboard: live usage, history for charts, cPanel-style usage bars.
const express = require('express');
const fs = require('fs');
const si = require('systeminformation');
const { run } = require('../lib/exec');
const store = require('../lib/store');
const sys = require('../lib/system');
const a = require('../lib/wrap');

const router = express.Router();
const history = [];               // { t, cpu, mem, rx, tx } every 10s, keep 1h
let lastNet = null;
let slowCache = { at: 0, data: null };

async function sample() {
  try {
    const [load, mem, net] = await Promise.all([si.currentLoad(), si.mem(), si.networkStats()]);
    const rx = net.reduce((s, n) => s + n.rx_bytes, 0), tx = net.reduce((s, n) => s + n.tx_bytes, 0);
    const now = Date.now();
    let rxs = 0, txs = 0;
    if (lastNet) { const dt = (now - lastNet.t) / 1000; rxs = Math.max(0, (rx - lastNet.rx) / dt); txs = Math.max(0, (tx - lastNet.tx) / dt); }
    lastNet = { t: now, rx, tx };
    history.push({ t: now, cpu: +load.currentLoad.toFixed(1), mem: +((mem.active / mem.total) * 100).toFixed(1), rx: Math.round(rxs), tx: Math.round(txs) });
    if (history.length > 360) history.shift();
  } catch (e) { console.error('sampler', e.message); }
}
router.startSampler = () => { sample(); setInterval(sample, 10000); };

async function duBytes(p) {
  try { return Number((await run('du', ['-sb', p], { timeout: 120000 })).split('\t')[0]) || 0; } catch { return 0; }
}
async function inodes() {
  try {
    const l = (await run('df', ['-i', '--output=iused,itotal', '/'])).trim().split('\n')[1].trim().split(/\s+/);
    return { used: Number(l[0]), total: Number(l[1]) };
  } catch { return { used: 0, total: 0 }; }
}

// Slow stats (du) refreshed at most every 5 minutes
async function slowStats() {
  if (slowCache.data && Date.now() - slowCache.at < 300000) return slowCache.data;
  const domains = Object.keys(store.get().domains);
  const perDomain = {};
  for (const d of domains) perDomain[d] = await duBytes(sys.siteRoot(d));
  // file count fallback when the filesystem doesn't report inodes (e.g. btrfs)
  let files = 0;
  try { files = Number((await run('sh', ['-c', 'find /var/www /var/vmail -xdev 2>/dev/null | wc -l'], { timeout: 120000 })).trim()) || 0; } catch {}
  const data = { dbDisk: await duBytes('/var/lib/mysql'), mongoDisk: await duBytes('/var/lib/mongodb'), mailDisk: await duBytes('/var/vmail'),
    backups: await duBytes(sys.BACKUP_DIR), perDomain, files };
  slowCache = { at: Date.now(), data };
  return data;
}

router.get('/', a(async (req, res) => {
  const [load, mem, fsSize, procs, os, cpu, time, netIfs, ino, slow] = await Promise.all([
    si.currentLoad(), si.mem(), si.fsSize(), si.processes(), si.osInfo(), si.cpu(), si.time(),
    si.networkStats(), inodes(), slowStats(),
  ]);
  const root = fsSize.find(f => f.mount === '/') || fsSize[0] || { used: 0, size: 0 };
  const st = store.get();
  const wpCount = Object.values(st.domains).filter(d => d.wordpress).length;
  const top = procs.list.sort((x, y) => y.cpu - x.cpu).slice(0, 8)
    .map(p => ({ pid: p.pid, name: p.name, user: p.user, cpu: +p.cpu.toFixed(1), mem: +p.mem.toFixed(1) }));
  const services = {};
  const fsx = require('fs');
  const optional = [['named', '/usr/sbin/named'], ['postfix', '/usr/sbin/postfix'], ['dovecot', '/usr/sbin/dovecot'], ['opendkim', '/usr/sbin/opendkim'], ['mongod', '/usr/bin/mongod']]
    .filter(([, bin]) => fsx.existsSync(bin)).map(([s]) => s);
  for (const s of ['nginx', 'mariadb', ...sys.installedPhp().map(v => `php${v}-fpm`), ...optional]) {
    try { services[s] = (await run('systemctl', ['is-active', s])).trim(); } catch { services[s] = 'inactive'; }
  }
  for (const d of Object.values(st.domains).filter(d => d.type === 'node')) {
    try { services[`node: ${d.domain}`] = (await run('systemctl', ['is-active', `hp-node-${d.domain}`])).trim(); } catch { services[`node: ${d.domain}`] = 'inactive'; }
  }
  res.json({
    server: { hostname: os.hostname, os: `${os.distro} ${os.release}`, kernel: os.kernel, uptime: time.uptime,
      cpuModel: `${cpu.manufacturer} ${cpu.brand}`, cores: cpu.cores, ip: process.env.SERVER_IP },
    load: { avg: load.avgLoad, cpu: +load.currentLoad.toFixed(1), perCore: load.cpus.map(c => +c.load.toFixed(0)) },
    usage: {
      disk: { used: root.used, total: root.size },
      memory: { used: mem.active, total: mem.total },
      swap: { used: mem.swapused, total: mem.swaptotal },
      inodes: ino.total ? ino : { used: slow.files, total: 0 },
      mongoDisk: slow.mongoDisk,
      mailDisk: slow.mailDisk,
      processes: { used: procs.all, running: procs.running },
      dbDisk: slow.dbDisk,
      backups: slow.backups,
      bandwidth: { rx: netIfs.reduce((s, n) => s + n.rx_bytes, 0), tx: netIfs.reduce((s, n) => s + n.tx_bytes, 0) },
    },
    counts: { domains: Object.keys(st.domains).length, wordpress: wpCount, databases: Object.keys(st.databases).length,
      ssl: Object.keys(st.domains).filter(sys.hasCert).length,
      emails: Object.keys(st.mail?.accounts || {}).length, forwarders: Object.keys(st.mail?.forwarders || {}).length,
      zones: Object.keys(st.dns || {}).length, nodeApps: Object.values(st.domains).filter(d => d.type === 'node').length,
      subdomains: Object.values(st.domains).filter(d => d.parent).length },
    perDomain: slow.perDomain,
    services, top, history,
  });
}));

module.exports = router;
