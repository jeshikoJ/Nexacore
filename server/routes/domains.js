const express = require('express');
const fs = require('fs');
const path = require('path');
const v = require('../lib/validate');
const sys = require('../lib/system');
const site = require('../lib/site');
const dns = require('../lib/dns');
const store = require('../lib/store');
const { run } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();

function getDomain(d) {
  const rec = store.get().domains[d];
  if (!rec) { const e = new Error('Domain not found'); e.status = 404; throw e; }
  return rec;
}

router.get('/', a(async (req, res) => {
  const list = Object.values(store.get().domains).map(d => ({
    ...d, ssl: sys.certInfo(d.domain), docRoot: sys.docRoot(d.domain),
  })).sort((x, y) => x.domain.localeCompare(y.domain));
  res.json({ domains: list, phpVersions: sys.installedPhp(), defaultPhp: process.env.DEFAULT_PHP, serverIp: process.env.SERVER_IP });
}));

router.post('/', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  const php = v.php(req.body.php || process.env.DEFAULT_PHP);
  if (store.get().domains[domain]) return res.status(409).json({ error: 'Domain already exists' });
  if (!sys.installedPhp().includes(php)) return res.status(400).json({ error: `PHP ${php} is not installed` });

  const user = v.siteUser(domain);
  await sys.createSiteUser(domain, user);
  const index = path.join(sys.docRoot(domain), 'index.html');
  if (!fs.existsSync(index)) {
    fs.writeFileSync(index, `<!doctype html><html><head><meta charset="utf-8"><title>${domain}</title>
<style>body{font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#f4f6fa;color:#1d2a44}</style>
</head><body><div><h1>${domain}</h1><p>This site is hosted and ready. Upload your files or install WordPress from the panel.</p></div></body></html>\n`);
    await sys.fixPerms(domain, user);
  }
  await sys.writePool(domain, user, php);

  const parent = site.parentDomain(domain);
  const www = req.body.www !== undefined ? !!req.body.www : !parent;
  store.update(s => { s.domains[domain] = { domain, user, php, www, type: 'php', parent: parent || null, created: new Date().toISOString(), wordpress: null }; });
  try { await site.rebuildVhost(domain); }
  catch (e) { store.update(s => { delete s.domains[domain]; }); await sys.removePool(domain); throw e; }

  // DNS: subdomain -> host record in the parent zone; otherwise its own zone
  let dnsNote = '';
  try {
    if (parent && store.get().dns?.[parent]) {
      const host = domain.slice(0, -(parent.length + 1));
      await dns.upsert(parent, host, 'A', process.env.SERVER_IP);
      if (www) await dns.upsert(parent, `www.${host}`, 'A', process.env.SERVER_IP);
      dnsNote = `Added ${host} to the ${parent} DNS zone.`;
    } else if (!parent) {
      await dns.createZone(domain, { www });
      const ns = dns.nsHosts();
      dnsNote = ns.length ? `DNS zone created. Set the domain's nameservers to ${ns.join(' and ')} at your registrar.` : '';
    }
  } catch (e) { dnsNote = `DNS zone not created: ${e.message}`; }

  require('../lib/autossl').kick(domain);   // SSL is issued automatically once DNS points here
  res.json({ ok: true, domain, docRoot: sys.docRoot(domain), dnsNote,
    dns: `Point an A record for ${domain}${www ? ` and www.${domain}` : ''} to ${process.env.SERVER_IP}` });
}));

router.delete('/:domain', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const rec = getDomain(domain);
  const deleteFiles = req.query.files === '1';
  const boxes = Object.keys(store.get().mail?.accounts || {}).filter(e => e.endsWith('@' + domain));
  if (boxes.length) return res.status(400).json({ error: `Delete the ${boxes.length} email account(s) of this domain first (Email page).` });
  if (rec.type === 'node') await require('../lib/nodeapp').removeApp(domain).catch(() => {});
  if (store.get().mail?.domains?.[domain]) {
    store.update(s => { delete s.mail.domains[domain]; for (const f of Object.keys(s.mail.forwarders)) if (f.endsWith('@' + domain)) delete s.mail.forwarders[f]; });
    const mail = require('../lib/mail');
    await mail.removeDkim(domain).catch(() => {});
    await mail.writeDkimTables().catch(() => {});
    await mail.writeMaps().catch(() => {});
  }
  if (rec.parent && store.get().dns?.[rec.parent]) {
    const host = domain.slice(0, -(rec.parent.length + 1));
    await dns.removeHost(rec.parent, host).catch(() => {});
    await dns.removeHost(rec.parent, `www.${host}`).catch(() => {});
  } else if (store.get().dns?.[domain] && store.get().settings.nsBase !== domain && req.query.keepDns !== '1') {
    await dns.deleteZone(domain).catch(() => {});
  }
  await sys.removeVhost(domain);
  await sys.removePool(domain);
  if (rec.wordpress?.db) await sys.dropDb(rec.wordpress.db, rec.wordpress.dbUser).catch(() => {});
  if (deleteFiles) await run('rm', ['-rf', '--one-file-system', sys.siteRoot(domain)]);
  await sys.deleteSiteUser(rec.user);
  if (sys.hasCert(domain)) await run('certbot', ['delete', '--non-interactive', '--cert-name', domain]).catch(() => {});
  store.update(s => {
    delete s.domains[domain];
    for (const [k, d] of Object.entries(s.databases)) if (d.domain === domain) delete s.databases[k];
  });
  res.json({ ok: true, filesKept: !deleteFiles ? sys.siteRoot(domain) : null });
}));

router.post('/:domain/php', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const rec = getDomain(domain);
  const php = v.php(req.body.php);
  if (!sys.installedPhp().includes(php)) return res.status(400).json({ error: `PHP ${php} is not installed` });
  await sys.writePool(domain, rec.user, php);
  store.update(s => { s.domains[domain].php = php; });
  res.json({ ok: true, php });
}));

router.post('/:domain/fix-permissions', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const rec = getDomain(domain);
  await sys.fixPerms(domain, rec.user);
  res.json({ ok: true });
}));

router.get('/:domain/logs', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  getDomain(domain);
  const type = req.query.type === 'access' ? 'access' : 'error';
  const file = `/var/log/nginx/${domain}.${type}.log`;
  let lines = '';
  if (fs.existsSync(file)) lines = await run('tail', ['-n', '200', file]);
  res.json({ file, lines });
}));

module.exports = router;
