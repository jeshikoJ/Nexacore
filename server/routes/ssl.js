// Let's Encrypt SSL for each domain, all domains at once, and the panel hostname.
const express = require('express');
const fs = require('fs');
const dns = require('dns').promises;
const v = require('../lib/validate');
const sys = require('../lib/system');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const a = require('../lib/wrap');

const router = express.Router();
const IP = () => process.env.SERVER_IP;

async function pointsHere(host) {
  try { return (await dns.resolve4(host)).includes(IP()); } catch { return false; }
}
// Proxied domains (e.g. Cloudflare orange cloud) resolve to the proxy's IPs — still worth trying
async function resolvesAnywhere(host) {
  try { return (await dns.resolve4(host)).length > 0; } catch { return false; }
}

async function secureDomain(domain, email, log) {
  const names = [];
  if (await pointsHere(domain)) names.push(domain);
  else if (await resolvesAnywhere(domain)) { names.push(domain); log(`! ${domain} resolves to another IP (Cloudflare proxy?) — trying anyway`); }
  else log(`✖ ${domain} has no DNS A record — skipped`);
  if (!names.length) throw new Error(`${domain}: DNS not pointing to this server yet`);
  const rec0 = store.get().domains[domain];
  if (rec0?.www !== false) {
    if (await resolvesAnywhere(`www.${domain}`)) names.push(`www.${domain}`); else log(`! www.${domain} has no DNS record — certificate without www`);
  }
  for (const al of rec0?.web?.aliases || []) {
    for (const h of [al, `www.${al}`]) { if (await pointsHere(h)) names.push(h); else log(`! ${h} not pointing here — skipped`); }
  }
  await sys.issueCert(names, email, log);
  await require('../lib/site').rebuildVhost(domain);
  if (store.get().domains[domain]?.wordpress) {
    const rec = store.get().domains[domain];
    const { asUser } = require('../lib/exec');
    const url = `https://${domain}`;
    const o = { cwd: sys.siteRoot(domain), env: { ...process.env, HOME: sys.siteRoot(domain) } };
    for (const opt of ['home', 'siteurl'])
      await asUser(rec.user, 'wp', ['--path=' + sys.docRoot(domain), '--skip-plugins', '--skip-themes', 'option', 'update', opt, url], o).catch(() => {});
    log('WordPress URLs switched to https');
  }
  log(`✔ ${domain} secured`);
}

router.get('/', a(async (req, res) => {
  const st = store.get();
  const domains = await Promise.all(Object.keys(st.domains).sort().map(async d => ({
    domain: d, cert: sys.certInfo(d), dns: (await pointsHere(d)) || (await resolvesAnywhere(d)), www: st.domains[d].www !== false,
    dnsWww: st.domains[d].www !== false ? await resolvesAnywhere(`www.${d}`) : null,
  })));
  res.json({ domains, email: st.settings.sslEmail || '', panelHost: st.settings.panelHost || '', serverIp: IP(),
    autoSsl: st.settings.autoSsl !== false, autoSslState: st.settings.autoSslState || {} });
}));

router.post('/settings', a(async (req, res) => {
  const email = req.body.email ? v.email(req.body.email) : (store.get().settings.sslEmail || '');
  store.update(s => { s.settings.sslEmail = email; if (req.body.autoSsl !== undefined) s.settings.autoSsl = !!req.body.autoSsl; });
  if (req.body.autoSsl) require('../lib/autossl').run().catch(() => {});
  res.json({ ok: true });
}));

router.post('/issue', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  if (!store.get().domains[domain]) return res.status(404).json({ error: 'Domain not found' });
  const email = store.get().settings.sslEmail;
  const job = jobs.start(`SSL for ${domain}`, log => secureDomain(domain, email, log));
  res.json({ job: job.id });
}));

// "SSL for the whole server": issue/renew for every domain
router.post('/issue-all', a(async (req, res) => {
  const email = store.get().settings.sslEmail;
  const job = jobs.start('SSL for all domains', async log => {
    let ok = 0, fail = 0;
    for (const d of Object.keys(store.get().domains)) {
      try { await secureDomain(d, email, log); ok++; } catch (e) { log(`✖ ${e.message}`); fail++; }
    }
    log(`Done: ${ok} secured, ${fail} failed`);
    if (!ok && fail) throw new Error('No domains could be secured');
  });
  res.json({ job: job.id });
}));

// Secure the panel itself with a hostname, e.g. panel.example.com
router.post('/panel', a(async (req, res) => {
  const host = String(req.body.host || '').trim().toLowerCase();
  if (!/^(?!-)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/.test(host)) return res.status(400).json({ error: 'Invalid hostname' });
  const email = store.get().settings.sslEmail;
  const job = jobs.start(`Panel SSL for ${host}`, async log => {
    if (!(await pointsHere(host))) throw new Error(`${host} does not resolve to ${IP()}`);
    // Reuse an existing certificate (e.g. the host is also a website here) instead of re-issuing it without www
    if (sys.hasCert(host)) log(`Using the existing certificate for ${host}`); else await sys.issueCert([host], email, log);
    const conf = '/etc/nginx/sites-enabled/hostpanel.conf';
    const prev = fs.readFileSync(conf, 'utf8');
    const next = prev
      .replace(/ssl_certificate\s+\S+;/, `ssl_certificate     ${sys.certDir(host)}/fullchain.pem;`)
      .replace(/ssl_certificate_key\s+\S+;/, `ssl_certificate_key ${sys.certDir(host)}/privkey.pem;`);
    fs.writeFileSync(conf, next);
    try { await sys.reloadNginx(); } catch (e) { fs.writeFileSync(conf, prev); await sys.reloadNginx(); throw e; }
    store.update(s => { s.settings.panelHost = host; });
    log(`✔ Panel now at https://${host}:${process.env.PANEL_PORT}`);
  });
  res.json({ job: job.id });
}));

module.exports = router;
