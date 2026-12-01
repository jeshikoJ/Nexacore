// SSH Access: manage root's authorized keys, generate key pairs, password-login toggle.
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const AK = '/root/.ssh/authorized_keys';
const SSHD_DROPIN = '/etc/ssh/sshd_config.d/00-hostpanel.conf';
const KEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/=]{40,16000}( [^\r\n]{0,200})?$/;
const bad = m => { const e = new Error(m); e.status = 400; return e; };

function readKeys() {
  if (!fs.existsSync(AK)) return [];
  return fs.readFileSync(AK, 'utf8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
}
function writeKeys(lines) {
  fs.mkdirSync('/root/.ssh', { recursive: true, mode: 0o700 });
  fs.writeFileSync(AK, lines.join('\n') + (lines.length ? '\n' : ''), { mode: 0o600 });
}
async function fingerprint(line) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-')), 'k.pub');
  fs.writeFileSync(tmp, line + '\n');
  try { return (await run('ssh-keygen', ['-lf', tmp])).trim().split(' ')[1]; } catch { return 'invalid'; }
  finally { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); }
}
async function passwordAuth() {
  try { return /passwordauthentication yes/i.test(await run('sshd', ['-T'])); } catch { return null; }
}

router.get('/', a(async (req, res) => {
  const keys = await Promise.all(readKeys().map(async line => {
    const [type, , ...c] = line.split(' ');
    return { type, comment: c.join(' '), fingerprint: await fingerprint(line) };
  }));
  res.json({ keys, passwordAuth: await passwordAuth(), host: process.env.SERVER_IP });
}));

router.post('/keys', a(async (req, res) => {
  const line = String(req.body.key || '').trim().replace(/\s+/g, ' ');
  if (!KEY_RE.test(line)) throw bad('Paste a public key (starts with ssh-ed25519, ssh-rsa or ecdsa-…)');
  const fp = await fingerprint(line);
  if (fp === 'invalid') throw bad('Not a valid public key');
  const keys = readKeys();
  for (const k of keys) if ((await fingerprint(k)) === fp) throw bad('Key already added');
  writeKeys([...keys, line]);
  res.json({ ok: true, fingerprint: fp });
}));

// Generate an ed25519 key pair, authorize the public half, return the private key once
router.post('/generate', a(async (req, res) => {
  const comment = String(req.body.comment || 'hostpanel').replace(/[^A-Za-z0-9@._-]/g, '').slice(0, 60) || 'hostpanel';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpgen-'));
  try {
    await run('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', comment, '-f', path.join(dir, 'id')]);
    const pub = fs.readFileSync(path.join(dir, 'id.pub'), 'utf8').trim();
    const priv = fs.readFileSync(path.join(dir, 'id'), 'utf8');
    writeKeys([...readKeys(), pub]);
    res.json({ ok: true, publicKey: pub, privateKey: priv, fingerprint: await fingerprint(pub) });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}));

router.delete('/keys/:fp', a(async (req, res) => {
  const fp = String(req.params.fp);
  const keep = [];
  for (const k of readKeys()) if ((await fingerprint(k)) !== fp) keep.push(k);
  if ((await passwordAuth()) === false && keep.length === 0) throw bad('Password login is disabled — removing the last key would lock you out. Enable password login first.');
  writeKeys(keep);
  res.json({ ok: true });
}));

router.post('/password-auth', a(async (req, res) => {
  const enable = !!req.body.enabled;
  if (!enable && readKeys().length === 0) throw bad('Add an SSH key first — otherwise you will be locked out of SSH.');
  const prev = fs.existsSync(SSHD_DROPIN) ? fs.readFileSync(SSHD_DROPIN, 'utf8') : null;
  fs.writeFileSync(SSHD_DROPIN, `# Managed by HostPanel\nPasswordAuthentication ${enable ? 'yes' : 'no'}\nKbdInteractiveAuthentication no\nPermitRootLogin ${enable ? 'yes' : 'prohibit-password'}\n`);
  try { await run('sshd', ['-t']); }
  catch (e) { if (prev) fs.writeFileSync(SSHD_DROPIN, prev); else fs.unlinkSync(SSHD_DROPIN); throw e; }
  await run('systemctl', ['reload', 'ssh']).catch(() => run('systemctl', ['reload', 'sshd']));
  res.json({ ok: true, passwordAuth: await passwordAuth() });
}));

module.exports = router;
