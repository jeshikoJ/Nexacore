// Email: mail domains, mailboxes, forwarders, DKIM/SPF/DMARC, mail hostname + webmail.
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');
const dnsLookup = require('dns').promises;
const v = require('../lib/validate');
const mail = require('../lib/mail');
const dns = require('../lib/dns');
const sys = require('../lib/system');
const store = require('../lib/store');
const jobs = require('../lib/jobs');
const { run } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const LOCAL_RE = /^[a-z0-9]([a-z0-9._+-]{0,62}[a-z0-9])?$/;
const genPass = () => crypto.randomBytes(15).toString('base64').replace(/[+/=]/g, '').slice(0, 16);
const local = l => { l = String(l || '').trim().toLowerCase(); if (!LOCAL_RE.test(l)) throw new v.BadInput('Invalid mailbox name'); return l; };
const upd = fn => store.update(s => { s.mail ||= { domains: {}, accounts: {}, forwarders: {} }; fn(s.mail, s); });
const M = () => store.get().mail || { domains: {}, accounts: {}, forwarders: {} };
const needInstalled = (req, res, next) => mail.installed() ? next() : res.status(400).json({ error: 'Mail server is not installed. Re-run install.sh.' });

router.get('/', a(async (req, res) => {
  const st = M();
  const services = {};
  for (const s of ['postfix', 'dovecot', 'opendkim']) {
    try { services[s] = (await run('systemctl', ['is-active', s])).trim(); } catch { services[s] = 'inactive'; }
  }
  const accounts = await Promise.all(Object.entries(st.accounts).sort().map(async ([email, acc]) => ({
    email, quota: acc.quota, created: acc.created, used: await mail.mailboxSize(email),
  })));
  const s = store.get().settings;
  res.json({
    installed: mail.installed(), services,
    mailHost: s.mailHost || '', mailHostSecured: !!(s.mailHost && sys.hasCert(s.mailHost)),
    hostedDomains: Object.keys(store.get().domains).sort(),
    domains: Object.entries(st.domains).map(([d, info]) => ({ domain: d, ...info, hasZone: !!store.get().dns?.[d] })).sort((x, y) => x.domain.localeCompare(y.domain)),
    accounts,
    forwarders: Object.entries(st.forwarders).map(([source, f]) => ({ source, ...f })),
    serverIp: process.env.SERVER_IP,
  });
}));

router.get('/check', a(async (req, res) => {
  const out = { port25: await mail.checkPort25(), ptr: [] };
  try { out.ptr = await dnsLookup.reverse(process.env.SERVER_IP); } catch {}
  out.ptrOk = !!store.get().settings.mailHost && out.ptr.includes(store.get().settings.mailHost);
  res.json(out);
}));

router.use(needInstalled);

// Enable mail for a domain: DKIM key + DNS records (if the zone is ours)
router.post('/domains', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  if (!store.get().domains[domain] && !store.get().dns?.[domain]) return res.status(404).json({ error: 'Add the domain first' });
  const dkim = await mail.ensureDkim(domain);
  upd(mm => { mm.domains[domain] = { dkim, created: new Date().toISOString() }; });
  await mail.writeDkimTables();
  await mail.writeMaps();
  const host = store.get().settings.mailHost || `mail.${domain}`;
  if (store.get().dns?.[domain]) {
    await dns.upsert(domain, `${mail.SELECTOR}._domainkey`, 'TXT', dkim);
    await dns.upsert(domain, '@', 'MX', host, { prio: 10 });
    await dns.upsert(domain, '@', 'TXT', `v=spf1 a mx ip4:${process.env.SERVER_IP} ~all`);
    await dns.upsert(domain, '_dmarc', 'TXT', `v=DMARC1; p=quarantine; rua=mailto:postmaster@${domain}`);
  }
  res.json({ ok: true, records: dnsRecords(domain, dkim, host) });
}));

function dnsRecords(domain, dkim, host) {
  return [
    { type: 'MX', name: '@', value: host, prio: 10 },
    { type: 'TXT', name: '@', value: `v=spf1 a mx ip4:${process.env.SERVER_IP} ~all` },
    { type: 'TXT', name: `${mail.SELECTOR}._domainkey`, value: dkim },
    { type: 'TXT', name: '_dmarc', value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${domain}` },
  ];
}

router.get('/domains/:domain/records', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const info = M().domains[domain];
  if (!info) return res.status(404).json({ error: 'Mail not enabled for this domain' });
  res.json({ records: dnsRecords(domain, info.dkim, store.get().settings.mailHost || `mail.${domain}`) });
}));

router.delete('/domains/:domain', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const st = M();
  const boxes = Object.keys(st.accounts).filter(e => e.endsWith('@' + domain));
  if (boxes.length && req.query.force !== '1') return res.status(400).json({ error: `Delete its ${boxes.length} mailbox(es) first` });
  for (const e of boxes) await mail.deleteMailbox(e);
  upd(mm => {
    delete mm.domains[domain];
    for (const e of Object.keys(mm.accounts)) if (e.endsWith('@' + domain)) delete mm.accounts[e];
    for (const e of Object.keys(mm.forwarders)) if (e.endsWith('@' + domain)) delete mm.forwarders[e];
  });
  await mail.removeDkim(domain);
  await mail.writeDkimTables();
  await mail.writeMaps();
  if (store.get().dns?.[domain]) await dns.save(domain, z => { z.records = z.records.filter(r => r.name !== `${mail.SELECTOR}._domainkey`); });
  res.json({ ok: true });
}));

// ---------- mailboxes ----------
router.post('/accounts', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  if (!M().domains[domain]) return res.status(400).json({ error: 'Enable mail for this domain first' });
  const email = `${local(req.body.user)}@${domain}`;
  if (M().accounts[email]) return res.status(409).json({ error: 'Mailbox exists' });
  if (M().forwarders[email] && !M().forwarders[email].keepCopy) return res.status(409).json({ error: 'A forwarder uses this address' });
  const pass = req.body.password ? v.password(req.body.password) : genPass();
  const quota = Math.min(102400, Math.max(50, Number(req.body.quota) || 1024));
  const hash = await mail.hashPassword(pass);
  upd(mm => { mm.accounts[email] = { hash, quota, created: new Date().toISOString() }; });
  await mail.writeMaps();
  res.json({ ok: true, email, password: pass, settings: clientSettings() });
}));

function clientSettings() {
  const host = store.get().settings.mailHost || '(set a mail hostname)';
  return { host, imap: '993 (SSL/TLS)', pop3: '995 (SSL/TLS)', smtp: '465 (SSL/TLS) or 587 (STARTTLS)', username: 'full email address' };
}
router.get('/client-settings', (req, res) => res.json(clientSettings()));

router.post('/accounts/:email/password', a(async (req, res) => {
  const email = String(req.params.email).toLowerCase();
  if (!M().accounts[email]) return res.status(404).json({ error: 'Mailbox not found' });
  const pass = req.body.password ? v.password(req.body.password) : genPass();
  const hash = await mail.hashPassword(pass);
  upd(mm => { mm.accounts[email].hash = hash; });
  await mail.writeMaps();
  res.json({ ok: true, email, password: pass });
}));

router.post('/accounts/:email/quota', a(async (req, res) => {
  const email = String(req.params.email).toLowerCase();
  if (!M().accounts[email]) return res.status(404).json({ error: 'Mailbox not found' });
  const quota = Math.min(102400, Math.max(50, Number(req.body.quota) || 1024));
  upd(mm => { mm.accounts[email].quota = quota; });
  await mail.writeMaps();
  res.json({ ok: true });
}));

router.delete('/accounts/:email', a(async (req, res) => {
  const email = String(req.params.email).toLowerCase();
  if (!M().accounts[email]) return res.status(404).json({ error: 'Mailbox not found' });
  upd(mm => { delete mm.accounts[email]; });
  await mail.writeMaps();
  if (req.query.keepFiles !== '1') await mail.deleteMailbox(email);
  res.json({ ok: true });
}));

// ---------- forwarders ----------
router.post('/forwarders', a(async (req, res) => {
  const domain = v.domain(req.body.domain);
  if (!M().domains[domain]) return res.status(400).json({ error: 'Enable mail for this domain first' });
  const source = `${local(req.body.user)}@${domain}`;
  const to = String(req.body.to || '').split(/[\s,]+/).filter(Boolean).map(v.email);
  if (!to.length) return res.status(400).json({ error: 'Add at least one destination' });
  upd(mm => { mm.forwarders[source] = { to, keepCopy: !!req.body.keepCopy, created: new Date().toISOString() }; });
  await mail.writeMaps();
  res.json({ ok: true });
}));

router.delete('/forwarders/:source', a(async (req, res) => {
  const source = String(req.params.source).toLowerCase();
  upd(mm => { delete mm.forwarders[source]; });
  await mail.writeMaps();
  res.json({ ok: true });
}));

// ---------- mail hostname: cert + webmail vhost ----------
router.post('/hostname', a(async (req, res) => {
  const host = v.domain(req.body.host);
  const email = store.get().settings.sslEmail;
  const job = jobs.start(`Mail hostname ${host}`, async log => {
    let ips = [];
    try { ips = await dnsLookup.resolve4(host); } catch {}
    if (!ips.includes(process.env.SERVER_IP)) throw new Error(`${host} must have an A record pointing to ${process.env.SERVER_IP}`);
    await sys.issueCert([host], email, log);
    store.update(s => { s.settings.mailHost = host; });
    log('Configuring Postfix and Dovecot TLS');
    await mail.useCert(host);
    log('Publishing webmail on https://' + host);
    const sock = `/run/php/php${process.env.DEFAULT_PHP}-fpm.sock`;
    const conf = `/etc/nginx/hostpanel-sites/_mailhost.conf`;
    const prev = fs.existsSync(conf) ? fs.readFileSync(conf, 'utf8') : null;
    fs.writeFileSync(conf, `server {
    listen 80;${require('fs').existsSync('/proc/net/if_inet6') ? ' listen [::]:80;' : ''}
    server_name ${host};
    location ^~ /.well-known/acme-challenge/ { root ${sys.ACME_ROOT}; }
    location / { return 301 https://$host$request_uri; }
}
server {
    listen 443 ssl http2;${require('fs').existsSync('/proc/net/if_inet6') ? ' listen [::]:443 ssl http2;' : ''}
    server_name ${host};
    ssl_certificate     /etc/letsencrypt/live/${host}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${host}/privkey.pem;
    root /usr/share/roundcube;
    index index.php;
    client_max_body_size 50m;
    location ~ ^/(config|temp|logs|bin|SQL|installer)/ { deny all; }
    location ~ /\\. { deny all; }
    location ~ \\.php$ {
        try_files $uri =404;
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
        fastcgi_pass unix:${sock};
    }
}
`);
    try { await sys.reloadNginx(); }
    catch (e) { if (prev) fs.writeFileSync(conf, prev); else fs.unlinkSync(conf); await sys.reloadNginx(); throw e; }
    log(`✔ Webmail: https://${host}  ·  IMAP/SMTP host: ${host}`);
    log(`Ask your VPS provider to set reverse DNS (PTR) of ${process.env.SERVER_IP} to ${host}`);
  });
  res.json({ job: job.id });
}));

module.exports = router;
