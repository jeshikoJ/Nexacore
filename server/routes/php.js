// PHP versions: list, install, remove, edit php.ini values per version.
const express = require('express');
const fs = require('fs');
const v = require('../lib/validate');
const sys = require('../lib/system');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const { run, stream } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const AVAILABLE = ['5.6', '7.0', '7.1', '7.2', '7.3', '7.4', '8.0', '8.1', '8.2', '8.3', '8.4'];
const EXT = ['fpm', 'cli', 'mysql', 'curl', 'gd', 'mbstring', 'xml', 'zip', 'intl', 'bcmath', 'soap', 'imagick', 'opcache', 'readline'];
const INI_KEYS = ['memory_limit', 'upload_max_filesize', 'post_max_size', 'max_execution_time', 'max_input_vars', 'max_input_time', 'display_errors'];
const iniFile = ver => `/etc/php/${ver}/fpm/conf.d/99-hostpanel.ini`;

router.get('/', a(async (req, res) => {
  const installed = sys.installedPhp();
  const usage = {};
  for (const d of Object.values(store.get().domains)) (usage[d.php] ||= []).push(d.domain);
  const versions = await Promise.all(installed.map(async ver => {
    let status = 'inactive';
    try { status = (await run('systemctl', ['is-active', `php${ver}-fpm`])).trim(); } catch {}
    let ini = {};
    if (fs.existsSync(iniFile(ver))) {
      for (const l of fs.readFileSync(iniFile(ver), 'utf8').split('\n')) {
        const m = l.match(/^(\w+)\s*=\s*(.+)$/); if (m) ini[m[1]] = m[2].trim();
      }
    }
    let modules = [];
    try { modules = (await run(`php${ver}`, ['-m'])).split('\n').filter(m => m && !m.startsWith('[')); } catch {}
    return { version: ver, status, domains: usage[ver] || [], ini, modules };
  }));
  res.json({ versions, available: AVAILABLE.filter(x => !installed.includes(x)), iniKeys: INI_KEYS, default: process.env.DEFAULT_PHP });
}));

router.post('/install', a(async (req, res) => {
  const ver = v.php(req.body.version);
  if (!AVAILABLE.includes(ver)) return res.status(400).json({ error: 'Unsupported version' });
  const job = jobs.start(`Install PHP ${ver}`, async log => {
    await stream('apt-get', ['update', '-y'], log);
    await stream('apt-get', ['install', '-y', ...EXT.map(e => `php${ver}-${e}`)], log).catch(async e => {
      log('Retrying without optional extensions…');
      await stream('apt-get', ['install', '-y', `php${ver}-fpm`, `php${ver}-cli`, `php${ver}-mysql`, `php${ver}-curl`,
        `php${ver}-gd`, `php${ver}-mbstring`, `php${ver}-xml`, `php${ver}-zip`], log);
    });
    await run('systemctl', ['enable', '--now', `php${ver}-fpm`]);
  });
  res.json({ job: job.id });
}));

router.post('/uninstall', a(async (req, res) => {
  const ver = v.php(req.body.version);
  if (ver === process.env.DEFAULT_PHP) return res.status(400).json({ error: 'Cannot remove the default PHP version (used by phpMyAdmin)' });
  const inUse = Object.values(store.get().domains).filter(d => d.php === ver).map(d => d.domain);
  if (inUse.length) return res.status(400).json({ error: `Used by: ${inUse.join(', ')}. Switch those domains first.` });
  const job = jobs.start(`Remove PHP ${ver}`, async log => {
    const pkgs = (await run('dpkg-query', ['-W', '-f=${Package}\n'])).split('\n').filter(p => p.startsWith(`php${ver}`));
    if (pkgs.length) await stream('apt-get', ['purge', '-y', ...pkgs], log);
    await stream('apt-get', ['autoremove', '-y'], log);
  });
  res.json({ job: job.id });
}));

router.post('/:version/ini', a(async (req, res) => {
  const ver = v.php(req.params.version);
  if (!sys.installedPhp().includes(ver)) return res.status(404).json({ error: 'Not installed' });
  const lines = [];
  for (const k of INI_KEYS) {
    const val = String(req.body[k] ?? '').trim();
    if (!val) continue;
    if (!/^[A-Za-z0-9.]{1,16}$/.test(val)) return res.status(400).json({ error: `Invalid value for ${k}` });
    lines.push(`${k} = ${val}`);
  }
  fs.writeFileSync(iniFile(ver), lines.join('\n') + '\n');
  await sys.reloadFpm(ver);
  res.json({ ok: true });
}));

router.post('/:version/restart', a(async (req, res) => {
  const ver = v.php(req.params.version);
  await run('systemctl', ['restart', `php${ver}-fpm`]);
  res.json({ ok: true });
}));

module.exports = router;
