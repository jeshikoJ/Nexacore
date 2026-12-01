// Per-domain website tools (cPanel: Redirects, Aliases, Directory Privacy, Indexes, Error Pages,
// Optimize Website, Hotlink Protection, Leech/flood protection, ModSecurity).
const express = require('express');
const crypto = require('crypto');
const v = require('../lib/validate');
const site = require('../lib/site');
const dns = require('../lib/dns');
const store = require('../lib/store');
const { runInput } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const id = () => crypto.randomBytes(4).toString('hex');
const USER_RE = /^[A-Za-z0-9._-]{1,32}$/;

function getRec(d) {
  const rec = store.get().domains[d];
  if (!rec) { const e = new Error('Domain not found'); e.status = 404; throw e; }
  return rec;
}

// Apply a change to rec.web, rebuild the vhost, and roll the store back if Nginx rejects it
async function change(domain, fn) {
  const before = JSON.stringify(store.get().domains[domain].web || {});
  store.update(s => { s.domains[domain].web ||= {}; fn(s.domains[domain].web, s); });
  try { await site.rebuildVhost(domain); }
  catch (e) {
    store.update(s => { s.domains[domain].web = JSON.parse(before); });
    await site.rebuildVhost(domain).catch(() => {});
    throw e;
  }
  return store.get().domains[domain].web;
}

router.get('/:domain', a(async (req, res) => {
  const domain = v.domain(req.params.domain);
  const rec = getRec(domain);
  const w = JSON.parse(JSON.stringify(rec.web || {}));
  for (const p of w.privacy || []) p.users = p.users.map(u => ({ user: u.user }));      // never send hashes
  res.json({ domain, type: rec.type || 'php', web: w, modsecAvailable: site.modsecAvailable() });
}));

// ----- Redirects -----
router.post('/:domain/redirects', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const r = { id: id(), from: site.checkPath(req.body.from, 'source path'), to: site.checkUrl(req.body.to), code: Number(req.body.code) === 302 ? 302 : 301, wildcard: !!req.body.wildcard };
  if (r.from === '/' && !r.wildcard) throw new v.BadInput('To redirect the whole site, use "Redirect entire domain"');
  res.json({ ok: true, web: await change(domain, w => { w.redirects = [...(w.redirects || []).filter(x => x.from !== r.from), r]; }) });
}));
router.delete('/:domain/redirects/:id', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  res.json({ ok: true, web: await change(domain, w => { w.redirects = (w.redirects || []).filter(x => x.id !== req.params.id); }) });
}));
router.post('/:domain/redirect-all', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const val = req.body.to ? { to: site.checkUrl(req.body.to).replace(/\/$/, ''), code: Number(req.body.code) === 302 ? 302 : 301, keepPath: req.body.keepPath !== false } : null;
  res.json({ ok: true, web: await change(domain, w => { w.redirectAll = val; }) });
}));

// ----- Aliases (parked domains) -----
router.post('/:domain/aliases', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const alias = v.domain(req.body.alias);
  const st = store.get();
  if (st.domains[alias] || Object.values(st.domains).some(d => (d.web?.aliases || []).includes(alias))) throw new v.BadInput(`${alias} is already in use`);
  const web = await change(domain, w => { w.aliases = [...(w.aliases || []), alias]; });
  let dnsNote = '';
  try { if (!site.parentDomain(alias)) { await dns.createZone(alias); dnsNote = 'DNS zone created.'; } } catch (e) { dnsNote = e.message; }
  res.json({ ok: true, web, dnsNote, note: `Point ${alias} to ${process.env.SERVER_IP}, then re-issue SSL for ${domain} to include it.` });
}));
router.delete('/:domain/aliases/:alias', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const alias = v.domain(req.params.alias);
  const web = await change(domain, w => { w.aliases = (w.aliases || []).filter(x => x !== alias); });
  if (req.query.dns === '1' && store.get().dns?.[alias] && store.get().settings.nsBase !== alias) await dns.deleteZone(alias).catch(() => {});
  res.json({ ok: true, web });
}));

// ----- Directory privacy -----
async function hashPass(p) { return (await runInput('openssl', ['passwd', '-6', '-stdin'], p + '\n')).trim(); }
router.post('/:domain/privacy', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const p = site.checkPath(req.body.path, 'folder');
  const user = String(req.body.user || '').trim();
  if (!USER_RE.test(user)) throw new v.BadInput('Username: letters, numbers, . _ - (max 32)');
  const hash = await hashPass(v.password(req.body.password, 6));
  res.json({ ok: true, web: await change(domain, w => {
    w.privacy ||= [];
    let f = w.privacy.find(x => x.path === p);
    if (!f) { f = { id: id(), path: p, users: [] }; w.privacy.push(f); }
    f.users = [...f.users.filter(u => u.user !== user), { user, hash }];
  }) });
}));
router.delete('/:domain/privacy/:id/:user?', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  res.json({ ok: true, web: await change(domain, w => {
    w.privacy = (w.privacy || []).map(f => f.id !== req.params.id ? f : (req.params.user ? { ...f, users: f.users.filter(u => u.user !== req.params.user) } : null))
      .filter(f => f && f.users.length);
  }) });
}));

// ----- Indexes (directory listing) -----
router.post('/:domain/indexes', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const p = site.checkPath(req.body.path, 'folder');
  res.json({ ok: true, web: await change(domain, w => {
    w.indexes = (w.indexes || []).filter(x => x !== p);
    if (req.body.enabled) w.indexes.push(p);
  }) });
}));

// ----- Error pages -----
router.post('/:domain/error-pages', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const code = String(req.body.code);
  if (!/^(400|401|403|404|500|502|503)$/.test(code)) throw new v.BadInput('Unsupported status code');
  const p = req.body.path ? site.checkPath(req.body.path, 'page path') : null;
  res.json({ ok: true, web: await change(domain, w => { w.errorPages ||= {}; if (p) w.errorPages[code] = p; else delete w.errorPages[code]; }) });
}));

// ----- Optimize (gzip) -----
router.post('/:domain/optimize', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  res.json({ ok: true, web: await change(domain, w => { w.gzip = !!req.body.gzip; }) });
}));

// ----- Hotlink protection -----
router.post('/:domain/hotlink', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const allow = String(req.body.allow || '').split(/[\s,]+/).filter(Boolean).map(x => x.toLowerCase());
  if (allow.some(x => !/^[a-z0-9.*-]{1,253}$/.test(x))) throw new v.BadInput('Allowed sites: domain names only, e.g. google.com');
  const exts = String(req.body.exts || 'jpg,jpeg,png,gif,webp,svg,mp4,mp3').split(/[\s,]+/).filter(Boolean).map(x => x.toLowerCase().replace(/^\./, ''));
  if (exts.some(x => !/^[a-z0-9]{1,8}$/.test(x))) throw new v.BadInput('Invalid file extension');
  res.json({ ok: true, web: await change(domain, w => { w.hotlink = { enabled: !!req.body.enabled, allow, exts }; }) });
}));

// ----- Flood / leech protection (rate limit) -----
router.post('/:domain/ratelimit', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  const rps = Math.min(1000, Math.max(1, Number(req.body.rps) || 10));
  const burst = Math.min(5000, Math.max(1, Number(req.body.burst) || 20));
  res.json({ ok: true, web: await change(domain, w => { w.rateLimit = { enabled: !!req.body.enabled, rps, burst }; }) });
}));

// ----- ModSecurity -----
router.post('/:domain/modsec', a(async (req, res) => {
  const domain = v.domain(req.params.domain); getRec(domain);
  if (req.body.enabled && !site.modsecAvailable()) throw new v.BadInput('ModSecurity is not installed. Install it from Security → ModSecurity.');
  res.json({ ok: true, web: await change(domain, w => { w.modsec = !!req.body.enabled; }) });
}));

module.exports = router;
