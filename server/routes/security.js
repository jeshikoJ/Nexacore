// Security: IP Blocker, ModSecurity (WAF), Two-factor authentication, API tokens.
const express = require('express');
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const store = require('../lib/store');
const sys = require('../lib/system');
const site = require('../lib/site');
const jobs = require('../lib/jobs');
const totp = require('../lib/totp');
const { run, stream } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const BLOCK_CONF = '/etc/nginx/conf.d/0-hp-blocked.conf';
const bad = m => { const e = new Error(m); e.status = 400; return e; };
const S = () => store.get().settings;

// ---------- IP Blocker ----------
function checkIp(ip) {
  ip = String(ip || '').trim();
  const [addr, bits] = ip.split('/');
  const fam = net.isIP(addr);
  if (!fam) throw bad('Enter an IP address or range, e.g. 1.2.3.4 or 1.2.3.0/24');
  if (bits !== undefined && !(/^\d{1,3}$/.test(bits) && Number(bits) <= (fam === 4 ? 32 : 128) && Number(bits) >= (fam === 4 ? 8 : 16))) throw bad('Invalid prefix length');
  return ip;
}
async function applyBlocks() {
  const list = S().blockedIps || [];
  fs.writeFileSync(BLOCK_CONF, '# Managed by HostPanel IP Blocker\n' + list.map(b => `deny ${b.ip};`).join('\n') + '\n');
  await sys.reloadNginx();
}

router.get('/ips', a(async (req, res) => res.json({ blocked: S().blockedIps || [], yourIp: req.ip })));

router.post('/ips', a(async (req, res) => {
  const ip = checkIp(req.body.ip);
  const me = String(req.ip || '').replace(/^::ffff:/, '');
  if (ip === me || (ip.includes('/') && require('net').BlockList && (() => { const bl = new net.BlockList(); const [n, p] = ip.split('/'); bl.addSubnet(n, Number(p), net.isIP(n) === 4 ? 'ipv4' : 'ipv6'); return bl.check(me, net.isIP(me) === 4 ? 'ipv4' : 'ipv6'); })()))
    throw bad(`That would block your own IP (${me})`);
  if ((S().blockedIps || []).some(b => b.ip === ip)) throw bad('Already blocked');
  const note = String(req.body.note || '').replace(/[\r\n]/g, '').slice(0, 80);
  store.update(s => { s.settings.blockedIps = [...(s.settings.blockedIps || []), { ip, note, created: new Date().toISOString() }]; });
  await applyBlocks();
  if (req.body.allPorts !== false) await run('ufw', ['insert', '1', 'deny', 'from', ip]).catch(e => console.error('ufw', e.message));
  res.json({ ok: true });
}));

router.delete('/ips/:ip', a(async (req, res) => {
  const ip = checkIp(decodeURIComponent(req.params.ip));
  store.update(s => { s.settings.blockedIps = (s.settings.blockedIps || []).filter(b => b.ip !== ip); });
  await applyBlocks();
  await run('ufw', ['delete', 'deny', 'from', ip]).catch(() => {});
  res.json({ ok: true });
}));

// ---------- ModSecurity ----------
router.get('/modsec', a(async (req, res) => {
  let mode = null;
  try { mode = (fs.readFileSync('/etc/modsecurity/modsecurity.conf', 'utf8').match(/^SecRuleEngine\s+(\S+)/m) || [])[1]; } catch {}
  const domains = Object.values(store.get().domains).map(d => ({ domain: d.domain, enabled: !!d.web?.modsec }));
  res.json({ available: site.modsecAvailable(), mode, domains });
}));

router.post('/modsec/install', a(async (req, res) => {
  const job = jobs.start('Install ModSecurity + OWASP CRS', async log => {
    await stream('apt-get', ['install', '-y', 'libnginx-mod-http-modsecurity', 'modsecurity-crs'], log)
      .catch(() => { throw new Error('ModSecurity packages are not available for this Ubuntu release. Ubuntu 24.04 has them; 22.04 may not.'); });
    // The nginx connector ships no base config, so write one (starts in DetectionOnly)
    fs.mkdirSync('/etc/modsecurity', { recursive: true });
    if (!fs.existsSync('/etc/modsecurity/modsecurity.conf')) {
      fs.writeFileSync('/etc/modsecurity/modsecurity.conf', `# Managed by HostPanel
SecRuleEngine DetectionOnly
SecRequestBodyAccess On
SecRequestBodyLimit 13107200
SecRequestBodyNoFilesLimit 131072
SecRequestBodyLimitAction Reject
SecResponseBodyAccess Off
SecPcreMatchLimit 100000
SecPcreMatchLimitRecursion 100000
SecTmpDir /tmp/
SecDataDir /tmp/
SecAuditEngine RelevantOnly
SecAuditLogRelevantStatus "^(?:5|4(?!04))"
SecAuditLogParts ABIJDEFHZ
SecAuditLogType Serial
SecAuditLog /var/log/nginx/modsec_audit.log
SecArgumentSeparator &
SecCookieFormat 0
SecStatusEngine Off
SecRule REQUEST_HEADERS:Content-Type "(?:application(?:/soap\\+|/)|text/)xml" "id:'200000',phase:1,t:none,t:lowercase,pass,nolog,ctl:requestBodyProcessor=XML"
SecRule REQUEST_HEADERS:Content-Type "application/json" "id:'200001',phase:1,t:none,t:lowercase,pass,nolog,ctl:requestBodyProcessor=JSON"
`);
    }
    fs.mkdirSync('/etc/nginx/modsec', { recursive: true });
    const crsSetup = ['/etc/modsecurity/crs/crs-setup.conf', '/usr/share/modsecurity-crs/crs-setup.conf'].find(f => fs.existsSync(f));
    const rules = ['/usr/share/modsecurity-crs/rules'].find(f => fs.existsSync(f));
    fs.writeFileSync(site.MODSEC_MAIN, ['Include /etc/modsecurity/modsecurity.conf', crsSetup && `Include ${crsSetup}`, rules && `Include ${rules}/*.conf`].filter(Boolean).join('\n') + '\n');
    await sys.reloadNginx();
    log('✔ Installed in DetectionOnly mode (logs attacks, blocks nothing). Switch to "On" to block, then enable per domain.');
  });
  res.json({ job: job.id });
}));

router.post('/modsec/mode', a(async (req, res) => {
  const mode = ['On', 'DetectionOnly', 'Off'].includes(req.body.mode) ? req.body.mode : null;
  if (!mode) throw bad('Mode must be On, DetectionOnly or Off');
  const f = '/etc/modsecurity/modsecurity.conf';
  const prev = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, prev.replace(/^SecRuleEngine\s+\S+/m, `SecRuleEngine ${mode}`));
  try { await sys.reloadNginx(); } catch (e) { fs.writeFileSync(f, prev); throw e; }
  res.json({ ok: true, mode });
}));

// ---------- Two-factor authentication (panel login) ----------
router.get('/2fa', a(async (req, res) => res.json({ enabled: !!S().totp?.enabled })));

router.post('/2fa/setup', a(async (req, res) => {
  const secret = totp.generateSecret();
  store.update(s => { s.settings.totpPending = secret; });
  const otpauth = totp.uri(secret, `${process.env.ADMIN_USER}@${process.env.SERVER_IP}`);
  const qr = await require('qrcode').toDataURL(otpauth, { margin: 1, width: 220 });
  res.json({ secret, otpauth, qr });
}));

router.post('/2fa/enable', a(async (req, res) => {
  const secret = S().totpPending;
  if (!secret) throw bad('Start setup first');
  const c = totp.verify(secret, req.body.code);
  if (c < 0) throw bad('Code is wrong — check the time on your phone');
  const recovery = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex'));
  store.update(s => {
    s.settings.totp = { enabled: true, secret, lastCounter: c, recovery: recovery.map(r => crypto.createHash('sha256').update(r).digest('hex')) };
    delete s.settings.totpPending;
  });
  res.json({ ok: true, recovery });
}));

router.post('/2fa/disable', a(async (req, res) => {
  const t = S().totp;
  if (!t?.enabled) return res.json({ ok: true });
  if (totp.verify(t.secret, req.body.code) < 0) throw bad('Enter a current code from your authenticator app');
  store.update(s => { delete s.settings.totp; });
  res.json({ ok: true });
}));

// ---------- API tokens ----------
router.get('/tokens', a(async (req, res) => {
  res.json({ tokens: (S().apiTokens || []).map(({ hash, ...t }) => t) });
}));
router.post('/tokens', a(async (req, res) => {
  const name = String(req.body.name || '').replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 50) || 'token';
  const id = crypto.randomBytes(4).toString('hex');
  const secret = crypto.randomBytes(24).toString('hex');
  const token = `hp_${id}_${secret}`;
  store.update(s => { s.settings.apiTokens = [...(s.settings.apiTokens || []), { id, name, hash: crypto.createHash('sha256').update(token).digest('hex'), created: new Date().toISOString(), lastUsed: null }]; });
  res.json({ ok: true, token, id, name, usage: `curl -k -H "Authorization: Bearer ${token}" https://${process.env.SERVER_IP}:${process.env.PANEL_PORT}/api/stats` });
}));
router.delete('/tokens/:id', a(async (req, res) => {
  store.update(s => { s.settings.apiTokens = (s.settings.apiTokens || []).filter(t => t.id !== req.params.id); });
  res.json({ ok: true });
}));

// Used by the malware scanner's "Block IP" action
router.blockIp = async (ip, note) => {
  ip = checkIp(ip);
  if (!(S().blockedIps || []).some(b => b.ip === ip)) store.update(s => { s.settings.blockedIps = [...(s.settings.blockedIps || []), { ip, note: String(note || '').slice(0, 80), created: new Date().toISOString() }]; });
  await applyBlocks();
  await run('ufw', ['insert', '1', 'deny', 'from', ip]).catch(() => {});
};

module.exports = router;
