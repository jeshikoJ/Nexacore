// Auto-SSL: every hosted domain gets a Let's Encrypt certificate automatically.
// Runs ~1 minute after a domain is added and then every 30 minutes for domains still without SSL.
// Retries back off (30 min for the first 3 tries, then every 6 h) to respect Let's Encrypt rate limits.
const dns = require('dns').promises;
const sys = require('./system');
const site = require('./site');
const store = require('./store');
const { asUser } = require('./exec');

const enabled = () => store.get().settings.autoSsl !== false;          // on by default
let running = false;

async function resolves(host) {
  try { return (await dns.resolve4(host)).length > 0; } catch { return false; }
}

function due(state) {
  if (!state?.last) return true;
  const wait = (state.tries || 0) < 3 ? 30 * 60000 : 6 * 3600000;
  return Date.now() - new Date(state.last).getTime() >= wait;
}

async function secure(domain, log = () => {}) {
  const rec = store.get().domains[domain];
  if (!rec) return false;
  if (!(await resolves(domain))) throw new Error(`${domain} has no DNS A record yet`);
  const names = [domain];
  if (rec.www !== false && (await resolves(`www.${domain}`))) names.push(`www.${domain}`);
  for (const al of rec.web?.aliases || []) {
    if (await resolves(al)) names.push(al);
    if (await resolves(`www.${al}`)) names.push(`www.${al}`);
  }
  await sys.issueCert(names, store.get().settings.sslEmail, log);
  await site.rebuildVhost(domain);
  // WordPress: switch home/siteurl to https
  if (rec.wordpress || require('fs').existsSync(`${sys.docRoot(domain)}/wp-config.php`)) {
    const o = { cwd: sys.siteRoot(domain), env: { ...process.env, HOME: sys.siteRoot(domain) } };
    const wp = args => asUser(rec.user, 'wp', [`--path=${sys.docRoot(domain)}`, '--skip-plugins', '--skip-themes', ...args], o);
    const home = (await wp(['option', 'get', 'home']).catch(() => '')).trim();
    if (home.startsWith('http://')) {
      for (const opt of ['home', 'siteurl']) await wp(['option', 'update', opt, home.replace(/^http:/, 'https:')]).catch(() => {});
    }
  }
  return true;
}

async function run() {
  if (running || !enabled()) return;
  running = true;
  try {
    for (const domain of Object.keys(store.get().domains)) {
      if (sys.hasCert(domain)) continue;
      const state = store.get().settings.autoSslState?.[domain];
      if (!due(state)) continue;
      let ok = false, error = null;
      try { ok = await secure(domain); console.log(`Auto-SSL: ${domain} secured`); }
      catch (e) { error = String(e.message).split('\n').filter(l => /Detail|DNS|error|Error|refused|timeout|NXDOMAIN/i.test(l)).slice(0, 2).join(' ') || String(e.message).slice(0, 200); console.log(`Auto-SSL: ${domain} not yet: ${error}`); }
      store.update(s => {
        s.settings.autoSslState ||= {};
        const prev = s.settings.autoSslState[domain] || {};
        s.settings.autoSslState[domain] = ok ? { last: new Date().toISOString(), ok: true, tries: 0 } : { last: new Date().toISOString(), ok: false, tries: (prev.tries || 0) + 1, error };
      });
    }
  } finally { running = false; }
}

// Called when a domain is added: forget old failures and try soon
function kick(domain) {
  store.update(s => { if (s.settings.autoSslState) delete s.settings.autoSslState[domain]; });
  setTimeout(() => run().catch(e => console.error('autossl', e)), 60000);
}

function start() {
  setTimeout(() => run().catch(e => console.error('autossl', e)), 90000);
  setInterval(() => run().catch(e => console.error('autossl', e)), 30 * 60000);
}

module.exports = { start, run, kick, secure, enabled };
