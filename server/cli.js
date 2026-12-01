#!/usr/bin/env node
// NexaCore recovery CLI (run as root on the server):
//   node /opt/hostpanel/server/cli.js reset-password [new-password]  -> set (or randomise) the admin password
//   node /opt/hostpanel/server/cli.js disable-2fa         -> turn off two-factor login
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const fs = require('fs');
const path = require('path');
const cmd = process.argv[2];
const { execFileSync } = require('child_process');
const svc = a => { try { execFileSync('systemctl', [a, 'hostpanel'], { stdio: 'ignore' }); } catch {} };
if (['disable-2fa', 'reset-password'].includes(cmd)) svc('stop');   // panel keeps state in memory
if (cmd === 'disable-2fa') {
  const store = require('./lib/store');
  store.update(s => { delete s.settings.totp; delete s.settings.totpPending; });
  svc('start'); console.log('Two-factor authentication disabled.');
} else if (cmd === 'reset-password') {
  const pass = process.argv[3] || require('crypto').randomBytes(12).toString('base64').replace(/[+/=]/g, '').slice(0, 16);
  const hash = require('bcryptjs').hashSync(pass, 12);
  const envFile = path.join(__dirname, '.env');
  fs.writeFileSync(envFile, fs.readFileSync(envFile, 'utf8').replace(/^ADMIN_HASH=.*$/m, `ADMIN_HASH=${hash}`), { mode: 0o600 });
  fs.writeFileSync('/root/hostpanel-admin-password.txt', pass + '\n', { mode: 0o600 });
  svc('start'); console.log(`New admin password: ${pass}`);
} else {
  console.log('Usage: node cli.js reset-password [new-password] | disable-2fa');
}
