// Mail server: Postfix (SMTP) + Dovecot (IMAP/POP3/LMTP) with virtual users, OpenDKIM signing.
// State lives in the store; config maps are regenerated from it on every change.
const fs = require('fs');
const path = require('path');
const { run, runInput } = require('./exec');
const store = require('./store');

const VMAIL = '/var/vmail';
const PF = '/etc/postfix';
const USERS = '/etc/dovecot/hp_users';
const DKIM = '/etc/opendkim';
const SELECTOR = 'hp';

const installed = () => fs.existsSync('/usr/sbin/postfix') && fs.existsSync('/usr/sbin/dovecot');
const m = () => store.get().mail || { domains: {}, accounts: {}, forwarders: {} };

async function hashPassword(pass) {
  const out = await runInput('openssl', ['passwd', '-6', '-stdin'], pass + '\n');
  return '{SHA512-CRYPT}' + out.trim();
}

function writeAtomic(file, content, mode = 0o640) {
  fs.writeFileSync(file + '.tmp', content, { mode });
  fs.renameSync(file + '.tmp', file);
}

async function writeMaps() {
  if (!installed()) throw new Error('Mail server is not installed');
  const st = m();
  const domains = Object.keys(st.domains).sort();
  writeAtomic(path.join(PF, 'hp_domains'), domains.map(d => `${d} OK`).join('\n') + '\n', 0o644);
  // value = owning login, so the same map doubles as smtpd_sender_login_maps (no sender spoofing)
  writeAtomic(path.join(PF, 'hp_mailboxes'), Object.keys(st.accounts).sort().map(e => `${e} ${e}`).join('\n') + '\n', 0o644);
  writeAtomic(path.join(PF, 'hp_aliases'), Object.entries(st.forwarders).sort()
    .map(([src, f]) => `${src} ${[...f.to, ...(f.keepCopy && st.accounts[src] ? [src] : [])].join(',')}`).join('\n') + '\n', 0o644);
  // Dovecot passwd-file: user:pass:uid:gid::home::extra
  const lines = Object.entries(st.accounts).sort().map(([e, acc]) => {
    const [local, dom] = e.split('@');
    return `${e}:${acc.hash}:5000:5000::${VMAIL}/${dom}/${local}::userdb_quota_rule=*:storage=${acc.quota || 1024}M`;
  });
  writeAtomic(USERS, lines.join('\n') + '\n', 0o640);
  await run('chown', ['root:dovecot', USERS]).catch(() => {});
  await run('postfix', ['reload']).catch(() => run('systemctl', ['reload', 'postfix']));
}

// ---------- DKIM ----------
async function ensureDkim(domain) {
  const dir = path.join(DKIM, 'keys', domain);
  const priv = path.join(dir, `${SELECTOR}.private`);
  if (!fs.existsSync(priv)) {
    fs.mkdirSync(dir, { recursive: true });
    await run('opendkim-genkey', ['-b', '2048', '-d', domain, '-s', SELECTOR, '-D', dir]);
    await run('chown', ['-R', 'opendkim:opendkim', dir]);
    await run('chmod', ['600', priv]);
  }
  const txt = fs.readFileSync(path.join(dir, `${SELECTOR}.txt`), 'utf8');
  const p = (txt.match(/"([^"]*)"/g) || []).map(s => s.slice(1, -1)).join('').replace(/\s+/g, ' ');
  return p.trim();                                       // "v=DKIM1; h=sha256; k=rsa; p=MIIB..."
}

async function writeDkimTables() {
  const domains = Object.keys(m().domains).sort();
  fs.mkdirSync(DKIM, { recursive: true });
  writeAtomic(path.join(DKIM, 'key.table'), domains.map(d => `${SELECTOR}._domainkey.${d} ${d}:${SELECTOR}:${DKIM}/keys/${d}/${SELECTOR}.private`).join('\n') + '\n', 0o644);
  writeAtomic(path.join(DKIM, 'signing.table'), domains.map(d => `*@${d} ${SELECTOR}._domainkey.${d}`).join('\n') + '\n', 0o644);
  await run('systemctl', ['restart', 'opendkim']).catch(() => {});
}

async function removeDkim(domain) {
  await run('rm', ['-rf', path.join(DKIM, 'keys', domain)]).catch(() => {});
}

async function mailboxSize(email) {
  const [local, dom] = email.split('@');
  try { return Number((await run('du', ['-sb', path.join(VMAIL, dom, local)])).split('\t')[0]) || 0; } catch { return 0; }
}

async function deleteMailbox(email) {
  const [local, dom] = email.split('@');
  if (!local || !dom) return;
  await run('rm', ['-rf', '--one-file-system', path.join(VMAIL, dom, local)]).catch(() => {});
}

// Point Postfix + Dovecot at a Let's Encrypt cert for the mail hostname
async function useCert(host) {
  const crt = `/etc/letsencrypt/live/${host}/fullchain.pem`, key = `/etc/letsencrypt/live/${host}/privkey.pem`;
  await run('postconf', ['-e', `myhostname=${host}`, `smtpd_tls_cert_file=${crt}`, `smtpd_tls_key_file=${key}`]);
  fs.writeFileSync('/etc/dovecot/conf.d/99-hostpanel-ssl.conf', `ssl = required\nssl_cert = <${crt}\nssl_key = <${key}\n`);
  fs.writeFileSync('/etc/mailname', host + '\n');
  await run('systemctl', ['restart', 'postfix']);
  await run('systemctl', ['restart', 'dovecot']);
}

// Outbound port 25 check (many VPS providers block it)
function checkPort25() {
  return new Promise(resolve => {
    const s = require('net').connect({ host: 'gmail-smtp-in.l.google.com', port: 25, timeout: 6000 });
    s.once('data', () => { s.destroy(); resolve(true); });
    s.once('timeout', () => { s.destroy(); resolve(false); });
    s.once('error', () => resolve(false));
  });
}

module.exports = { VMAIL, SELECTOR, installed, hashPassword, writeMaps, ensureDkim, writeDkimTables, removeDkim, mailboxSize, deleteMailbox, useCert, checkPort25 };
