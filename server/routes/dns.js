// DNS zones + nameserver settings.
const express = require('express');
const dnsLookup = require('dns').promises;
const v = require('../lib/validate');
const dns = require('../lib/dns');
const store = require('../lib/store');
const { run } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();

function zoneOr404(zone) {
  const z = store.get().dns?.[zone];
  if (!z) { const e = new Error('Zone not found'); e.status = 404; throw e; }
  return z;
}

router.get('/', a(async (req, res) => {
  let status = 'not installed';
  if (dns.installed()) { try { status = (await run('systemctl', ['is-active', 'named'])).trim(); } catch { status = 'inactive'; } }
  const s = store.get().settings;
  const zones = Object.values(store.get().dns || {}).map(z => ({ zone: z.zone, records: z.records.length, serial: z.serial }))
    .sort((x, y) => x.zone.localeCompare(y.zone));
  res.json({ status, nsBase: s.nsBase || '', nameservers: dns.nsHosts(), serverIp: process.env.SERVER_IP, zones, types: dns.TYPES });
}));

// Set ns1/ns2.<base>
router.post('/nameservers', a(async (req, res) => {
  const base = v.domain(req.body.base);
  store.update(s => { s.settings.nsBase = base; });
  if (!store.get().dns?.[base]) await dns.createZone(base);
  await dns.reapplyAll();
  res.json({ ok: true, nameservers: dns.nsHosts() });
}));

// Check what the public internet sees for a domain
router.get('/check/:zone', a(async (req, res) => {
  const zone = v.domain(req.params.zone);
  const out = { ns: [], a: [], mx: [] };
  try { out.ns = await dnsLookup.resolveNs(zone); } catch {}
  try { out.a = await dnsLookup.resolve4(zone); } catch {}
  try { out.mx = (await dnsLookup.resolveMx(zone)).map(m => `${m.priority} ${m.exchange}`); } catch {}
  const ours = dns.nsHosts();
  out.usingOurNs = ours.length > 0 && ours.every(h => out.ns.map(n => n.toLowerCase()).includes(h));
  out.pointsHere = out.a.includes(process.env.SERVER_IP);
  res.json(out);
}));

router.post('/zones', a(async (req, res) => {
  const zone = v.domain(req.body.zone);
  if (store.get().dns?.[zone]) return res.status(409).json({ error: 'Zone exists' });
  await dns.createZone(zone);
  res.json({ ok: true });
}));

router.get('/zones/:zone', a(async (req, res) => {
  const z = zoneOr404(v.domain(req.params.zone));
  res.json({ ...z, preview: dns.render(z.zone, z) });
}));

router.delete('/zones/:zone', a(async (req, res) => {
  const zone = v.domain(req.params.zone);
  zoneOr404(zone);
  if (store.get().settings.nsBase === zone) return res.status(400).json({ error: 'This zone hosts your nameservers. Change the nameserver base first.' });
  await dns.deleteZone(zone);
  res.json({ ok: true });
}));

router.post('/zones/:zone/records', a(async (req, res) => {
  const zone = v.domain(req.params.zone);
  zoneOr404(zone);
  const rec = dns.cleanRecord({ ...req.body, id: undefined });
  await dns.save(zone, z => { z.records.push(rec); });
  res.json({ ok: true, record: rec });
}));

router.put('/zones/:zone/records/:id', a(async (req, res) => {
  const zone = v.domain(req.params.zone);
  const z = zoneOr404(zone);
  if (!z.records.find(r => r.id === req.params.id)) return res.status(404).json({ error: 'Record not found' });
  const rec = dns.cleanRecord({ ...req.body, id: req.params.id });
  await dns.save(zone, zz => { zz.records = zz.records.map(r => (r.id === rec.id ? rec : r)); });
  res.json({ ok: true, record: rec });
}));

router.delete('/zones/:zone/records/:id', a(async (req, res) => {
  const zone = v.domain(req.params.zone);
  zoneOr404(zone);
  await dns.save(zone, z => { z.records = z.records.filter(r => r.id !== req.params.id); });
  res.json({ ok: true });
}));

router.post('/zones/:zone/reset', a(async (req, res) => {
  const zone = v.domain(req.params.zone);
  zoneOr404(zone);
  const keepDkim = store.get().dns[zone].records.filter(r => r.name.endsWith('_domainkey'));
  await dns.save(zone, z => { z.records = [...dns.defaultRecords(zone), ...keepDkim]; });
  res.json({ ok: true });
}));

// ---------- Dynamic DNS ----------
const crypto = require('crypto');
const net = require('net');
const sha = t => crypto.createHash('sha256').update(t).digest('hex');

router.get('/ddns/list', a(async (req, res) => {
  res.json({ hosts: Object.entries(store.get().ddns || {}).map(([id, h]) => ({ id, host: h.host, ip: h.ip, updated: h.updated, created: h.created })) });
}));

router.post('/ddns', a(async (req, res) => {
  const host = v.domain(req.body.host);
  const zone = Object.keys(store.get().dns || {}).filter(z => host === z || host.endsWith('.' + z)).sort((x, y) => y.length - x.length)[0];
  if (!zone) return res.status(400).json({ error: 'The host must be inside a DNS zone on this server' });
  const name = host === zone ? '@' : host.slice(0, -(zone.length + 1));
  const id = crypto.randomBytes(4).toString('hex');
  const token = crypto.randomBytes(24).toString('hex');
  store.update(s => { s.ddns ||= {}; s.ddns[id] = { host, zone, name, tokenHash: sha(token), ip: null, updated: null, created: new Date().toISOString() }; });
  const base = store.get().settings.panelHost ? `https://${store.get().settings.panelHost}:${process.env.PANEL_PORT}` : `https://${process.env.SERVER_IP}:${process.env.PANEL_PORT}`;
  res.json({ ok: true, id, host, url: `${base}/ddns/update?token=${token}`, note: 'Call this URL from your router or a cron job; add &ip=1.2.3.4 to set a specific IP.' });
}));

router.delete('/ddns/:id', a(async (req, res) => {
  store.update(s => { if (s.ddns) delete s.ddns[req.params.id]; });
  res.json({ ok: true });
}));

// Public (no login) — mounted in index.js at /ddns/update
router.publicUpdate = a(async (req, res) => {
  const token = String(req.query.token || '');
  const entry = Object.entries(store.get().ddns || {}).find(([, h]) => token.length === 48 && h.tokenHash === sha(token));
  if (!entry) return res.status(403).type('text').send('badauth');
  const [id, h] = entry;
  const ip = String(req.query.ip || req.ip || '').replace(/^::ffff:/, '');
  if (net.isIP(ip) !== 4) return res.status(400).type('text').send('badip (IPv4 only)');
  if (h.ip === ip) return res.type('text').send(`nochg ${ip}`);
  await dns.upsert(h.zone, h.name, 'A', ip, { ttl: 60 });
  store.update(s => { s.ddns[id].ip = ip; s.ddns[id].updated = new Date().toISOString(); });
  res.type('text').send(`good ${ip}`);
});

module.exports = router;
