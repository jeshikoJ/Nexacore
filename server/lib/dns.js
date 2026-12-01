// Authoritative DNS with BIND9. Zones live in the panel store and are rendered to zone files.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { run } = require('./exec');
const store = require('./store');

const ZONE_DIR = '/etc/bind/hostpanel';
const CONF = '/etc/bind/named.conf.hostpanel';
const TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA'];
const id = () => crypto.randomBytes(4).toString('hex');
const IP = () => process.env.SERVER_IP;

const installed = () => fs.existsSync('/etc/bind') && fs.existsSync('/usr/sbin/named');

function nsHosts() {
  const s = store.get().settings;
  return s.nsBase ? [`ns1.${s.nsBase}`, `ns2.${s.nsBase}`] : [];
}

// ---------- validation ----------
function bad(m) { const e = new Error(m); e.status = 400; return e; }
const HOST_RE = /^(@|\*|(\*\.)?([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?)(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?)*)$/i;
const FQDN_RE = /^([a-z0-9_]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\.?$/i;

function cleanRecord(r) {
  const type = String(r.type || '').toUpperCase();
  if (!TYPES.includes(type)) throw bad('Unsupported record type');
  let name = String(r.name || '@').trim().toLowerCase();
  if (!HOST_RE.test(name)) throw bad('Invalid record name');
  let value = String(r.value || '').trim();
  const ttl = Math.min(86400, Math.max(60, Number(r.ttl) || 3600));
  const prio = Number.isFinite(Number(r.prio)) ? Math.min(65535, Math.max(0, Number(r.prio))) : 10;
  if (/[\r\n;]/.test(value) && type !== 'TXT') throw bad('Invalid characters in value');
  switch (type) {
    case 'A': if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(value) || value.split('.').some(o => +o > 255)) throw bad('Invalid IPv4'); break;
    case 'AAAA': if (!/^[0-9a-f:]+$/i.test(value) || !value.includes(':')) throw bad('Invalid IPv6'); break;
    case 'CNAME': case 'NS': case 'MX':
      if (value !== '@' && !FQDN_RE.test(value) && !HOST_RE.test(value)) throw bad('Invalid hostname');
      if (type === 'CNAME' && name === '@') throw bad('CNAME is not allowed on @ — use an A record');
      break;
    case 'TXT':
      value = value.replace(/^"|"$/g, '').replace(/[\r\n]/g, '');
      if (value.length > 4000) throw bad('TXT too long');
      break;
    case 'SRV': if (!/^\d+ \d+ \S+$/.test(value)) throw bad('SRV value format: "weight port target"'); break;
    case 'CAA': if (!/^\d+ (issue|issuewild|iodef) "?[^"\s]+"?$/.test(value)) throw bad('CAA format: 0 issue "letsencrypt.org"'); break;
  }
  return { id: r.id || id(), name, type, value, ttl, prio };
}

// ---------- rendering ----------
const fqdnOut = v => (v === '@' ? '@' : FQDN_RE.test(v) && v.includes('.') && !v.endsWith('.') ? v + '.' : v);
function txtOut(v) {
  const chunks = v.match(/.{1,250}/g) || [''];
  return chunks.map(c => `"${c.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(' ');
}

function render(zone, z) {
  const ns = nsHosts();
  const primary = ns[0] || `ns1.${zone}`;
  const admin = `hostmaster.${zone}.`;
  const lines = [
    `$TTL 3600`,
    `@ IN SOA ${primary}. ${admin} ( ${z.serial} 3600 900 1209600 300 )`,
  ];
  for (const r of z.records) {
    const n = r.name;
    switch (r.type) {
      case 'MX': lines.push(`${n} ${r.ttl} IN MX ${r.prio} ${fqdnOut(r.value)}`); break;
      case 'CNAME': case 'NS': lines.push(`${n} ${r.ttl} IN ${r.type} ${fqdnOut(r.value)}`); break;
      case 'TXT': lines.push(`${n} ${r.ttl} IN TXT ${txtOut(r.value)}`); break;
      case 'SRV': { const [w, p, t] = r.value.split(' '); lines.push(`${n} ${r.ttl} IN SRV ${r.prio} ${w} ${p} ${fqdnOut(t)}`); break; }
      default: lines.push(`${n} ${r.ttl} IN ${r.type} ${r.value}`);
    }
  }
  return lines.join('\n') + '\n';
}

function nextSerial(old) {
  const today = Number(new Date().toISOString().slice(0, 10).replace(/-/g, '') + '00');
  return Math.max(today, (Number(old) || 0) + 1);
}

async function writeConf() {
  const zones = Object.keys(store.get().dns || {}).sort();
  const conf = zones.map(z => `zone "${z}" { type master; file "${ZONE_DIR}/${z}.db"; allow-transfer { none; }; };`).join('\n') + '\n';
  fs.writeFileSync(CONF, conf);
}

async function apply(zone) {
  if (!installed()) return;
  fs.mkdirSync(ZONE_DIR, { recursive: true });
  const z = store.get().dns[zone];
  const file = path.join(ZONE_DIR, `${zone}.db`);
  const tmp = file + '.new';
  fs.writeFileSync(tmp, render(zone, z));
  try { await run('named-checkzone', [zone, tmp]); }
  catch (e) { fs.unlinkSync(tmp); throw bad('Zone check failed: ' + e.message.split('\n').slice(-3).join(' ')); }
  fs.renameSync(tmp, file);
  await run('chown', ['root:bind', file]).catch(() => {});
  await writeConf();
  await run('rndc', ['reconfig']).catch(() => run('systemctl', ['reload', 'named']));
  await run('rndc', ['reload', zone]).catch(() => {});
}

function save(zone, fn) {
  store.update(s => {
    s.dns ||= {};
    const z = s.dns[zone];
    fn(z, s);
    z.serial = nextSerial(z.serial);
  });
  return apply(zone);
}

// ---------- defaults ----------
function defaultRecords(zone, { www = true } = {}) {
  const ip = IP();
  const ns = nsHosts();
  const recs = [{ name: '@', type: 'A', value: ip }];
  if (www) recs.push({ name: 'www', type: 'CNAME', value: zone });
  recs.push({ name: 'mail', type: 'A', value: ip });
  recs.push({ name: 'webmail', type: 'A', value: ip });
  recs.push({ name: '@', type: 'MX', value: `mail.${zone}`, prio: 10 });
  recs.push({ name: '@', type: 'TXT', value: `v=spf1 a mx ip4:${ip} ~all` });
  recs.push({ name: '_dmarc', type: 'TXT', value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${zone}` });
  recs.push({ name: '@', type: 'CAA', value: '0 issue "letsencrypt.org"' });
  if (ns.length) ns.forEach(h => recs.push({ name: '@', type: 'NS', value: h }));
  else recs.push({ name: '@', type: 'NS', value: `ns1.${zone}` }, { name: '@', type: 'NS', value: `ns2.${zone}` });
  // glue host records when this zone is the nameserver base
  const s = store.get().settings;
  if (!ns.length || s.nsBase === zone) recs.push({ name: 'ns1', type: 'A', value: ip }, { name: 'ns2', type: 'A', value: ip });
  return recs.map(cleanRecord);
}

async function createZone(zone, opts = {}) {
  if (store.get().dns?.[zone]) return;
  store.update(s => { s.dns ||= {}; s.dns[zone] = { zone, serial: nextSerial(0), records: defaultRecords(zone, opts), created: new Date().toISOString() }; });
  await apply(zone);
}

async function deleteZone(zone) {
  store.update(s => { if (s.dns) delete s.dns[zone]; });
  if (!installed()) return;
  const file = path.join(ZONE_DIR, `${zone}.db`);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  await writeConf();
  await run('rndc', ['reconfig']).catch(() => {});
}

// Add/replace host records (e.g. subdomain A records, DKIM) without duplicating
async function upsert(zone, name, type, value, extra = {}) {
  if (!store.get().dns?.[zone]) return false;
  await save(zone, z => {
    z.records = z.records.filter(r => !(r.name === name && r.type === type && (type !== 'TXT' || r.value.split(';')[0] === value.split(';')[0])));
    z.records.push(cleanRecord({ name, type, value, ...extra }));
  });
  return true;
}
async function removeHost(zone, name) {
  if (!store.get().dns?.[zone]) return;
  await save(zone, z => { z.records = z.records.filter(r => r.name !== name); });
}

// Re-render all zones (after nameserver base changes)
async function reapplyAll() {
  const ns = nsHosts();
  for (const zone of Object.keys(store.get().dns || {})) {
    await save(zone, (z, s) => {
      if (ns.length) {
        z.records = z.records.filter(r => !(r.type === 'NS' && r.name === '@'));
        ns.forEach(h => z.records.push(cleanRecord({ name: '@', type: 'NS', value: h })));
        if (s.settings.nsBase === zone) {
          z.records = z.records.filter(r => !(['ns1', 'ns2'].includes(r.name)));
          z.records.push(cleanRecord({ name: 'ns1', type: 'A', value: IP() }), cleanRecord({ name: 'ns2', type: 'A', value: IP() }));
        }
      }
    });
  }
}

module.exports = { TYPES, installed, nsHosts, cleanRecord, render, createZone, deleteZone, save, apply, upsert, removeHost, reapplyAll, defaultRecords };
