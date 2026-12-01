import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, openExternal } from './api.js';
import { UIProvider } from './ui.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Tools from './pages/Tools.jsx';
import Domains from './pages/Domains.jsx';
import WordPress from './pages/WordPress.jsx';
import Databases from './pages/Databases.jsx';
import Php from './pages/Php.jsx';
import Ssl from './pages/Ssl.jsx';
import Settings from './pages/Settings.jsx';
import Dns from './pages/Dns.jsx';
import Email from './pages/Email.jsx';
import Files from './pages/Files.jsx';
import NodeApps from './pages/NodeApps.jsx';
import Mongo from './pages/Mongo.jsx';
import Backups from './pages/Backups.jsx';
import SiteTools from './pages/SiteTools.jsx';
import Ftp from './pages/Ftp.jsx';
import DiskUsage from './pages/DiskUsage.jsx';
import Cron from './pages/Cron.jsx';
import Terminal from './pages/Terminal.jsx';
import Ssh from './pages/Ssh.jsx';
import Git from './pages/Git.jsx';
import Metrics from './pages/Metrics.jsx';
import Security from './pages/Security.jsx';
import Malware from './pages/Malware.jsx';
import Postgres from './pages/Postgres.jsx';

// Pages (route id → component). A route may carry a tab: #site/redirects
export const PAGES = {
  tools: { label: 'Tools', el: Tools }, dashboard: { label: 'Dashboard', el: Dashboard },
  domains: { label: 'Domains', el: Domains }, dns: { label: 'Zone Editor / Nameservers', el: Dns }, site: { label: 'Website Settings', el: SiteTools },
  files: { label: 'File Manager', el: Files }, disk: { label: 'Disk Usage', el: DiskUsage }, ftp: { label: 'FTP Accounts', el: Ftp },
  backups: { label: 'Backups', el: Backups }, git: { label: 'Git Version Control', el: Git },
  wordpress: { label: 'WordPress Manager', el: WordPress }, node: { label: 'Applications (Node.js, Python, Ruby, React)', el: NodeApps },
  ssl: { label: 'SSL / TLS', el: Ssl }, email: { label: 'Email', el: Email },
  databases: { label: 'MySQL® Databases', el: Databases }, postgres: { label: 'PostgreSQL Databases', el: Postgres }, mongo: { label: 'MongoDB', el: Mongo },
  metrics: { label: 'Metrics', el: Metrics }, security: { label: 'Security', el: Security }, malware: { label: 'Malware Scanner', el: Malware },
  cron: { label: 'Cron Jobs', el: Cron }, terminal: { label: 'Terminal', el: Terminal }, ssh: { label: 'SSH Access', el: Ssh },
  php: { label: 'MultiPHP Manager', el: Php }, settings: { label: 'Preferences', el: Settings },
};

// cPanel-style tool catalogue (used by the Tools home and the search box)
export const CATALOG = [
  { group: 'Email', items: [
    ['Email Accounts', 'email', '✉️'], ['Forwarders', 'email/forwarders', '↪️'], ['Mail Domains & DKIM', 'email/domains', '🛡️'], ['Webmail', '/webmail/', '📬'] ] },
  { group: 'Files', items: [
    ['File Manager', 'files', '🗂️'], ['Disk Usage', 'disk', '💽'], ['FTP Accounts', 'ftp', '📡'], ['Directory Privacy', 'site/privacy', '🔐'],
    ['Backup', 'backups', '💾'], ['Git™ Version Control', 'git', '🌿'] ] },
  { group: 'Databases', items: [
    ['phpMyAdmin', '/phpmyadmin/', '🐬'], ['MySQL® Databases', 'databases', '🗄️'], ['Remote MySQL®', 'databases/remote', '🌐'],
    ['PostgreSQL Databases', 'postgres', '🐘'], ['Adminer (DB admin)', '/dbadmin/', '🧮'], ['MongoDB', 'mongo', '🍃'] ] },
  { group: 'Domains', items: [
    ['Domains', 'domains', '🌍'], ['Aliases', 'site/aliases', '🔗'], ['Redirects', 'site/redirects', '➡️'], ['Zone Editor', 'dns', '🧭'], ['Dynamic DNS', 'dns/ddns', '🔄'] ] },
  { group: 'Metrics', items: [
    ['Visitors', 'metrics/visitors', '👥'], ['Errors', 'metrics/errors', '⚠️'], ['Bandwidth', 'metrics/bandwidth', '📶'], ['Raw Access', 'metrics/raw', '📄'],
    ['GoAccess Stats', 'metrics/report', '📈'], ['Resource Usage', 'metrics/resources', '⏱️'], ['Dashboard', 'dashboard', '📊'] ] },
  { group: 'Security', items: [
    ['Malware Scanner', 'malware', '🦠'], ['SSH Access', 'ssh', '🖥️'], ['IP Blocker', 'security/ips', '⛔'], ['SSL/TLS', 'ssl', '🔒'], ['API Tokens', 'security/tokens', '🔑'],
    ['Hotlink Protection', 'site/hotlink', '🖼️'], ['Leech / Flood Protection', 'site/flood', '🌊'], ['ModSecurity', 'security/modsec', '🧱'], ['Two-Factor Authentication', 'security/2fa', '📱'] ] },
  { group: 'Software', items: [
    ['WordPress Manager', 'wordpress', '📝'], ['MultiPHP Manager', 'php', '🐘'], ['MultiPHP INI Editor', 'php', '⚙️'], ['Optimize Website', 'site/optimize', '⚡'],
    ['Setup Node.js App', 'node', '🟩'], ['Setup Python App', 'node/python', '🐍'], ['Setup Ruby App', 'node/ruby', '💎'], ['React / Static Site', 'node/static', '⚛️'] ] },
  { group: 'Advanced', items: [
    ['Terminal', 'terminal', '⌨️'], ['Cron Jobs', 'cron', '⏰'], ['Error Pages', 'site/errors', '🚧'], ['Indexes', 'site/indexes', '📂'], ['Track DNS', 'dns', '🔎'] ] },
  { group: 'Preferences', items: [['Password & Security', 'settings', '🔏'], ['Two-Factor Authentication', 'security/2fa', '📱']] },
];

const SIDE = [
  ['tools', 'Tools', '⌂'], ['dashboard', 'Dashboard', '▦'], ['domains', 'Domains', '◍'], ['files', 'File Manager', '🗀'], ['email', 'Email', '✉'],
  ['wordpress', 'WordPress', 'W'], ['databases', 'Databases', '⛁'], ['node', 'Applications', 'JS'], ['metrics', 'Metrics', '📈'],
  ['security', 'Security', '🛡'], ['malware', 'Malware Scanner', '🦠'], ['terminal', 'Terminal', '>_'], ['settings', 'Preferences', '⚙'],
];

function Login({ onLogin }) {
  const [u, setU] = useState('admin'); const [p, setP] = useState(''); const [code, setCode] = useState('');
  const [need2fa, setNeed2fa] = useState(false); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ username: u, password: p, code: code || undefined }) });
      const d = await r.json().catch(() => ({}));
      if (d.need2fa) { setNeed2fa(true); if (code) setErr(d.error); }
      else if (!r.ok) setErr(d.error || 'Login failed');
      else onLogin();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <div className="brand big"><span className="logo">N</span>NexaCore</div>
        {!need2fa ? <>
          <label>Username<input value={u} onChange={e => setU(e.target.value)} autoComplete="username" /></label>
          <label>Password<input type="password" value={p} onChange={e => setP(e.target.value)} autoComplete="current-password" autoFocus /></label>
        </> : <label>Authenticator code (or a recovery code)<input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus placeholder="123456" /></label>}
        {err && <div className="err">{err}</div>}
        <button className="btn primary block" disabled={busy}>{busy ? 'Signing in…' : need2fa ? 'Verify' : 'Log in'}</button>
      </form>
    </div>
  );
}

function SearchTools() {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const k = e => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { e.preventDefault(); ref.current?.focus(); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  const all = useMemo(() => CATALOG.flatMap(g => g.items.map(([label, to, icon]) => ({ label, to, icon, group: g.group }))), []);
  const hits = q ? all.filter(t => (t.label + ' ' + t.group).toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  const go = t => { setQ(''); setOpen(false); if (t.to.startsWith('/')) openExternal(t.to); else location.hash = t.to; };
  return (
    <div className="search-tools">
      <input ref={ref} value={q} placeholder="Search Tools (/)" onChange={e => { setQ(e.target.value); setOpen(true); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={e => { if (e.key === 'Enter' && hits[0]) go(hits[0]); if (e.key === 'Escape') { setQ(''); e.target.blur(); } }} />
      {open && hits.length > 0 && <div className="search-pop">{hits.map(t => <a key={t.label + t.to} onMouseDown={() => go(t)}><span>{t.icon}</span>{t.label}<em>{t.group}</em></a>)}</div>}
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState(undefined);
  const [route, setRoute] = useState(() => location.hash.slice(1) || 'tools');
  const [navOpen, setNavOpen] = useState(false);

  const check = () => api('/auth/me').then(setMe).catch(() => setMe(null));
  useEffect(() => { check(); const f = () => setMe(null); window.addEventListener('hp-logout', f); return () => window.removeEventListener('hp-logout', f); }, []);
  useEffect(() => { const f = () => { setRoute(location.hash.slice(1) || 'tools'); window.scrollTo(0, 0); }; window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);

  if (me === undefined) return <div className="center-screen"><span className="spinner" /></div>;
  if (!me) return <Login onLogin={check} />;

  const [pageId, tab] = route.split('/');
  const cur = PAGES[pageId] ? pageId : 'tools';
  const Page = PAGES[cur].el;
  const logout = async () => { await api('/auth/logout', { method: 'POST' }); setMe(null); };

  return (
    <UIProvider>
      <div className="shell">
        <aside className={'side' + (navOpen ? ' open' : '')}>
          <a className="brand" href="#tools"><span className="logo">N</span>NexaCore</a>
          <nav>
            {SIDE.map(([id, label, icon]) => (
              <a key={id} href={'#' + id} className={id === cur ? 'active' : ''} onClick={() => setNavOpen(false)}><span className="nav-ic">{icon}</span>{label}</a>
            ))}
            <div className="nav-sep">Quick links</div>
            <a href="#" onClick={e => { e.preventDefault(); openExternal('/phpmyadmin/'); }}><span className="nav-ic">pma</span>phpMyAdmin ↗</a>
            <a href="/webmail/" target="_blank" rel="noreferrer"><span className="nav-ic">rc</span>Webmail ↗</a>
          </nav>
        </aside>
        <main>
          <header className="top">
            <button className="icon-btn burger" onClick={() => setNavOpen(o => !o)} aria-label="Menu">☰</button>
            <h1>{PAGES[cur].label}</h1>
            <div className="top-right"><SearchTools /><span className="muted hide-sm">{me.serverIp}</span><button className="btn sm ghost" onClick={logout}>Log out</button></div>
          </header>
          <div className="content"><Page key={cur} me={me} tab={tab} /></div>
        </main>
      </div>
    </UIProvider>
  );
}
