// Per-domain website tools — cPanel: Redirects, Aliases, Directory Privacy, Indexes, Error Pages,
// Optimize Website, Hotlink Protection, Leech/flood protection, ModSecurity.
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUI, Confirm } from '../ui.jsx';
import { useDomains, DomainPicker, Tabs } from './common.jsx';

const TABS = [['redirects', 'Redirects'], ['aliases', 'Aliases'], ['privacy', 'Directory Privacy'], ['indexes', 'Indexes'], ['errors', 'Error Pages'],
  ['optimize', 'Optimize'], ['hotlink', 'Hotlink Protection'], ['flood', 'Leech / Flood'], ['modsec', 'ModSecurity']];

export default function SiteTools({ tab = 'redirects' }) {
  const { toast } = useUI();
  const [domain, setDomain, domains] = useDomains();
  const [data, setData] = useState(null);
  const load = () => domain && api(`/web/${domain}`).then(setData).catch(e => toast(e.message, 'bad'));
  useEffect(() => { setData(null); load(); }, [domain]);
  const call = async (path, body, method = 'POST', msg = 'Saved') => {
    try { const r = await api(`/web/${domain}/${path}`, { method, body }); toast(r.note || msg); if (r.dnsNote) toast(r.dnsNote); load(); return true; }
    catch (e) { toast(e.message, 'bad'); return false; }
  };
  if (!domains) return <div className="center"><span className="spinner" /></div>;
  if (!domains.length) return <section className="card empty">Add a domain first.</section>;
  const w = data?.web || {};

  return (
    <>
      <div className="toolbar"><DomainPicker domains={domains} value={domain} onChange={setDomain} /></div>
      <Tabs tabs={TABS} active={tab} base="site" />
      {!data ? <div className="center"><span className="spinner" /></div> : <>
        {tab === 'redirects' && <Redirects w={w} call={call} domain={domain} />}
        {tab === 'aliases' && <Aliases w={w} call={call} domain={domain} />}
        {tab === 'privacy' && <Privacy w={w} call={call} />}
        {tab === 'indexes' && <Indexes w={w} call={call} />}
        {tab === 'errors' && <ErrorPages w={w} call={call} />}
        {tab === 'optimize' && <Optimize w={w} call={call} />}
        {tab === 'hotlink' && <Hotlink w={w} call={call} domain={domain} />}
        {tab === 'flood' && <Flood w={w} call={call} />}
        {tab === 'modsec' && <ModSec w={w} call={call} available={data.modsecAvailable} />}
      </>}
    </>
  );
}

function Redirects({ w, call, domain }) {
  const [f, setF] = useState({ from: '/', to: 'https://', code: 301, wildcard: false });
  const [all, setAll] = useState({ to: w.redirectAll?.to || '', code: w.redirectAll?.code || 301, keepPath: w.redirectAll?.keepPath !== false });
  return <>
    <section className="card">
      <h2>Redirect entire domain</h2>
      {w.redirectAll && <p className="note">All of <b>{domain}</b> currently redirects ({w.redirectAll.code}) to <b>{w.redirectAll.to}</b>.</p>}
      <div className="inline wrap">
        <select value={all.code} onChange={e => setAll({ ...all, code: +e.target.value })} style={{ maxWidth: 170 }}><option value={301}>301 Permanent</option><option value={302}>302 Temporary</option></select>
        <input value={all.to} onChange={e => setAll({ ...all, to: e.target.value })} placeholder="https://newdomain.com" />
        <button className="btn primary" onClick={() => call('redirect-all', all)}>Save</button>
        {w.redirectAll && <button className="btn danger-ghost" onClick={() => call('redirect-all', { to: '' })}>Remove</button>}
      </div>
      <label className="check"><input type="checkbox" checked={all.keepPath} onChange={e => setAll({ ...all, keepPath: e.target.checked })} /> Keep the path (example.com/page → newdomain.com/page)</label>
    </section>
    <section className="card">
      <h2>Add a redirect</h2>
      <div className="grid-redirect">
        <label>Type<select value={f.code} onChange={e => setF({ ...f, code: +e.target.value })}><option value={301}>301 Permanent</option><option value={302}>302 Temporary</option></select></label>
        <label>From path on {domain}<input value={f.from} onChange={e => setF({ ...f, from: e.target.value })} placeholder="/old-page" /></label>
        <label>Redirects to<input value={f.to} onChange={e => setF({ ...f, to: e.target.value })} placeholder="https://example.com/new-page" /></label>
      </div>
      <label className="check"><input type="checkbox" checked={f.wildcard} onChange={e => setF({ ...f, wildcard: e.target.checked })} /> Also redirect everything under this path (/old-page/anything)</label>
      <div className="row-end"><button className="btn primary" onClick={async () => { if (await call('redirects', f)) setF({ ...f, from: '/', to: 'https://' }); }}>Add</button></div>
    </section>
    <section className="card flush"><table className="tbl">
      <thead><tr><th>From</th><th>To</th><th>Type</th><th></th></tr></thead>
      <tbody>{(w.redirects || []).length === 0 ? <tr><td colSpan="4" className="empty">No redirects.</td></tr> : w.redirects.map(r =>
        <tr key={r.id}><td><code>{r.from}{r.wildcard ? '*' : ''}</code></td><td className="wrap-cell">{r.to}</td><td>{r.code}</td>
          <td className="actions"><button className="btn sm danger-ghost" onClick={() => call(`redirects/${r.id}`, undefined, 'DELETE', 'Removed')}>Delete</button></td></tr>)}</tbody>
    </table></section>
  </>;
}

function Aliases({ w, call, domain }) {
  const [alias, setAlias] = useState('');
  return <>
    <section className="card">
      <h2>Create an alias (parked domain)</h2>
      <p className="muted small">The alias shows the same website as <b>{domain}</b>. Point its DNS here, then re-issue SSL for {domain} on the SSL/TLS page so the certificate covers it.</p>
      <div className="inline"><input value={alias} onChange={e => setAlias(e.target.value)} placeholder="otherdomain.com" /><button className="btn primary" onClick={async () => { if (await call('aliases', { alias })) setAlias(''); }}>Add</button></div>
    </section>
    <section className="card flush"><table className="tbl">
      <thead><tr><th>Alias</th><th>Points to</th><th></th></tr></thead>
      <tbody>{(w.aliases || []).length === 0 ? <tr><td colSpan="3" className="empty">No aliases.</td></tr> : w.aliases.map(al =>
        <tr key={al}><td><b>{al}</b> <span className="muted small">+ www.{al}</span></td><td>{domain}</td>
          <td className="actions"><button className="btn sm danger-ghost" onClick={() => call(`aliases/${al}?dns=1`, undefined, 'DELETE', 'Removed')}>Remove</button></td></tr>)}</tbody>
    </table></section>
  </>;
}

function Privacy({ w, call }) {
  const [f, setF] = useState({ path: '/admin', user: '', password: '' });
  return <>
    <section className="card">
      <h2>Password-protect a folder</h2>
      <p className="muted small">Visitors must log in with this username and password to open the folder (path relative to the website root).</p>
      <div className="grid-redirect">
        <label>Folder<input value={f.path} onChange={e => setF({ ...f, path: e.target.value })} placeholder="/private" /></label>
        <label>Username<input value={f.user} onChange={e => setF({ ...f, user: e.target.value })} /></label>
        <label>Password<input type="text" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} /></label>
      </div>
      <div className="row-end"><button className="btn primary" onClick={async () => { if (await call('privacy', f)) setF({ ...f, user: '', password: '' }); }}>Save user</button></div>
    </section>
    {(w.privacy || []).map(p => <section key={p.id} className="card">
      <div className="toolbar"><h2 style={{ margin: 0 }}>🔐 {p.path}</h2><button className="btn sm danger-ghost" onClick={() => call(`privacy/${p.id}`, undefined, 'DELETE', 'Protection removed')}>Remove protection</button></div>
      <div className="chips">{p.users.map(u => <span key={u.user} className="chip">{u.user}<button className="btn sm danger-ghost" onClick={() => call(`privacy/${p.id}/${u.user}`, undefined, 'DELETE', 'User removed')}>×</button></span>)}</div>
    </section>)}
  </>;
}

function Indexes({ w, call }) {
  const [p, setP] = useState('/downloads');
  return <>
    <section className="card">
      <h2>Directory listing</h2>
      <p className="muted small">By default, folders without an index file return "403 Forbidden". Turn on listing to show the files in a folder.</p>
      <div className="inline"><input value={p} onChange={e => setP(e.target.value)} placeholder="/downloads" /><button className="btn primary" onClick={() => call('indexes', { path: p, enabled: true })}>Enable listing</button></div>
    </section>
    <section className="card flush"><table className="tbl">
      <thead><tr><th>Folder</th><th>Setting</th><th></th></tr></thead>
      <tbody>{(w.indexes || []).length === 0 ? <tr><td colSpan="3" className="empty">No folders with listing enabled (default: no listing).</td></tr> : w.indexes.map(ix =>
        <tr key={ix}><td><code>{ix}</code></td><td>Show file list</td><td className="actions"><button className="btn sm ghost" onClick={() => call('indexes', { path: ix, enabled: false })}>Disable</button></td></tr>)}</tbody>
    </table></section>
  </>;
}

function ErrorPages({ w, call }) {
  const codes = [['400', 'Bad Request'], ['401', 'Unauthorized'], ['403', 'Forbidden'], ['404', 'Not Found'], ['500', 'Internal Server Error'], ['502', 'Bad Gateway'], ['503', 'Service Unavailable']];
  const [vals, setVals] = useState(() => Object.fromEntries(codes.map(([c]) => [c, w.errorPages?.[c] || ''])));
  return <section className="card">
    <h2>Custom error pages</h2>
    <p className="muted small">Create the page with the File Manager (e.g. <code>public_html/404.html</code>), then enter its path here (<code>/404.html</code>).</p>
    <table className="tbl"><tbody>{codes.map(([c, l]) => <tr key={c}><td><b>{c}</b> <span className="muted">{l}</span></td>
      <td><input value={vals[c]} onChange={e => setVals({ ...vals, [c]: e.target.value })} placeholder="default" /></td>
      <td className="actions"><button className="btn sm" onClick={() => call('error-pages', { code: c, path: vals[c] || null })}>Save</button></td></tr>)}</tbody></table>
  </section>;
}

function Optimize({ w, call }) {
  return <section className="card">
    <h2>Optimize website</h2>
    <p className="muted small">Compress text content (HTML, CSS, JavaScript, JSON, SVG) before sending it. Pages usually load 60–80% smaller.</p>
    <label className="check"><input type="radio" checked={!w.gzip} onChange={() => call('optimize', { gzip: false })} /> Disabled</label>
    <label className="check"><input type="radio" checked={!!w.gzip} onChange={() => call('optimize', { gzip: true })} /> Compress all content (gzip)</label>
    <p className="muted small">Browser caching (30 days) for images, CSS, JS and fonts is always on.</p>
  </section>;
}

function Hotlink({ w, call, domain }) {
  const h = w.hotlink || {};
  const [f, setF] = useState({ enabled: !!h.enabled, allow: (h.allow || []).join(', '), exts: (h.exts || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'mp4', 'mp3']).join(', ') });
  return <section className="card">
    <h2>Hotlink protection {h.enabled ? <span className="pill ok">enabled</span> : <span className="pill">disabled</span>}</h2>
    <p className="muted small">Stops other websites from embedding your images and media (stealing bandwidth). {domain} and its subdomains are always allowed; direct visits are allowed.</p>
    <label>Also allow these sites (comma separated)<input value={f.allow} onChange={e => setF({ ...f, allow: e.target.value })} placeholder="google.com, *.facebook.com" /></label>
    <label>Protected file extensions<input value={f.exts} onChange={e => setF({ ...f, exts: e.target.value })} /></label>
    <div className="row-end">
      {h.enabled && <button className="btn ghost" onClick={() => call('hotlink', { ...f, enabled: false })}>Disable</button>}
      <button className="btn primary" onClick={() => call('hotlink', { ...f, enabled: true })}>{h.enabled ? 'Update' : 'Enable'}</button>
    </div>
  </section>;
}

function Flood({ w, call }) {
  const r = w.rateLimit || {};
  const [f, setF] = useState({ rps: r.rps || 10, burst: r.burst || 20 });
  return <section className="card">
    <h2>Leech / flood protection {r.enabled ? <span className="pill ok">enabled</span> : <span className="pill">disabled</span>}</h2>
    <p className="muted small">Limits how many requests a single IP address can make. Excess requests get "429 Too Many Requests". This protects against scrapers, brute-force logins and small floods.</p>
    <div className="grid-2 tight">
      <label>Requests per second per IP<input type="number" min="1" value={f.rps} onChange={e => setF({ ...f, rps: e.target.value })} /></label>
      <label>Burst allowance<input type="number" min="1" value={f.burst} onChange={e => setF({ ...f, burst: e.target.value })} /></label>
    </div>
    <div className="row-end">
      {r.enabled && <button className="btn ghost" onClick={() => call('ratelimit', { ...f, enabled: false })}>Disable</button>}
      <button className="btn primary" onClick={() => call('ratelimit', { ...f, enabled: true })}>{r.enabled ? 'Update' : 'Enable'}</button>
    </div>
  </section>;
}

function ModSec({ w, call, available }) {
  return <section className="card">
    <h2>ModSecurity (web application firewall)</h2>
    {!available ? <p className="note">ModSecurity is not installed. Install it from <a href="#security/modsec">Security → ModSecurity</a>.</p> : <>
      <p className="muted small">Blocks common attacks (SQL injection, XSS, path traversal) using the OWASP Core Rule Set. The server-wide mode (On / Detection only) is set on the Security page.</p>
      <label className="check"><input type="checkbox" checked={!!w.modsec} onChange={e => call('modsec', { enabled: e.target.checked })} /> Enable ModSecurity for this domain</label>
    </>}
  </section>;
}
