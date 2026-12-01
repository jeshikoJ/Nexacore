import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, Confirm, useUI } from '../ui.jsx';
import { openScanner } from './Malware.jsx';

export default function Domains() {
  const { toast } = useUI();
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const [del, setDel] = useState(null);
  const [logs, setLogs] = useState(null);
  const load = () => api('/domains').then(setData).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;

  const changePhp = async (d, php) => {
    try { await api(`/domains/${d}/php`, { method: 'POST', body: { php } }); toast(`${d} now uses PHP ${php}`); load(); }
    catch (e) { toast(e.message, 'bad'); }
  };

  return (
    <>
      <div className="toolbar">
        <p className="muted">Each domain gets its own Linux user, PHP-FPM pool and Nginx vhost. Point the domain's A record to <code>{data.serverIp}</code>.</p>
        <button className="btn primary" onClick={() => setAdding(true)}>+ Add domain</button>
      </div>
      <section className="card flush">
        <table className="tbl">
          <thead><tr><th>Domain</th><th>Type</th><th>PHP</th><th>SSL</th><th>WordPress</th><th></th></tr></thead>
          <tbody>
            {data.domains.length === 0 && <tr><td colSpan="6" className="empty">No domains yet. Click “Add domain”.</td></tr>}
            {data.domains.map(d => (
              <tr key={d.domain}>
                <td><a href={(d.ssl ? 'https://' : 'http://') + d.domain} target="_blank" rel="noreferrer"><b>{d.domain}</b></a>
                  {d.parent && <span className="pill">subdomain</span>}
                  <div className="muted small"><code className="small">{d.docRoot}</code></div></td>
                <td>{(d.type || 'php') === 'php' ? <span className="pill">PHP</span> : <a href="#node" className="pill ok">{d.type === 'node' ? `Node :${d.node?.port}` : 'Static'}</a>}</td>
                <td>
                  <select value={d.php} onChange={e => changePhp(d.domain, e.target.value)}>
                    {data.phpVersions.map(v => <option key={v} value={v}>PHP {v}</option>)}
                  </select>
                </td>
                <td>{d.ssl ? <span className="pill ok" title={`Expires ${d.ssl.validTo}`}>Secured</span> : <a className="pill warn" href="#ssl">None</a>}</td>
                <td>{d.wordpress ? <span className="pill ok">Installed</span> : <a href="#wordpress" className="muted small">Install</a>}</td>
                <td className="actions">
                  <a className="btn sm ghost" href="#files" onClick={() => { try { sessionStorage.setItem('hp-fm-domain', d.domain); } catch {} }}>Files</a>
                  <button className="btn sm ghost" onClick={() => setLogs({ domain: d.domain, type: 'error' })}>Logs</button>
                  <button className="btn sm ghost" onClick={() => openScanner(d.domain)}>Scan</button>
                  <button className="btn sm danger-ghost" onClick={() => setDel(d.domain)}>Remove</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {adding && <AddDomain data={data} onClose={() => setAdding(false)} onDone={load} />}
      {del && <DeleteDomain domain={del} onClose={() => setDel(null)} onDone={load} />}
      {logs && <Logs {...logs} onClose={() => setLogs(null)} />}
    </>
  );
}

function AddDomain({ data, onClose, onDone }) {
  const { toast } = useUI();
  const [domain, setDomain] = useState(''); const [php, setPhp] = useState(data.defaultPhp || data.phpVersions[0]);
  const [busy, setBusy] = useState(false); const [done, setDone] = useState(null);
  const [www, setWww] = useState(true); const [wwwTouched, setWwwTouched] = useState(false);
  const clean = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const parent = data.domains.map(d => d.domain).find(p => clean.endsWith('.' + p));
  const wwwOn = wwwTouched ? www : !parent;
  const submit = async e => {
    e.preventDefault(); setBusy(true);
    try { const r = await api('/domains', { method: 'POST', body: { domain, php, www: wwwOn } }); setDone(r); onDone(); toast(`${r.domain} added`); }
    catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add domain" onClose={onClose}>
      {done ? (
        <>
          <p>✔ <b>{done.domain}</b> is ready at <code>{done.docRoot}</code>.</p>
          <p className="note">{done.dns}. Then issue SSL from the SSL / TLS page.</p>
          {done.dnsNote && <p className="muted small">{done.dnsNote}</p>}
          <div className="row-end"><a className="btn primary" href="#wordpress" onClick={onClose}>Install WordPress</a><button className="btn" onClick={onClose}>Done</button></div>
        </>
      ) : (
        <form onSubmit={submit}>
          <label>Domain or subdomain<input value={domain} onChange={e => setDomain(e.target.value)} placeholder="example.com or blog.example.com" autoFocus required /></label>
          {parent && <p className="muted small">Subdomain of <b>{parent}</b> — its DNS record is added to the {parent} zone.</p>}
          <label className="check"><input type="checkbox" checked={wwwOn} onChange={e => { setWwwTouched(true); setWww(e.target.checked); }} /> Also serve www.{clean || 'example.com'}</label>
          <label>PHP version<select value={php} onChange={e => setPhp(e.target.value)}>{data.phpVersions.map(v => <option key={v}>{v}</option>)}</select></label>
          <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Add domain'}</button></div>
        </form>
      )}
    </Modal>
  );
}

function DeleteDomain({ domain, onClose, onDone }) {
  const { toast } = useUI();
  const [files, setFiles] = useState(false);
  return (
    <Confirm title={`Remove ${domain}?`} danger confirmLabel="Remove domain" onClose={onClose}
      message="This removes the Nginx vhost, PHP pool, SSL certificate, DNS zone, Node app and the WordPress database (if any). Delete its email accounts first."
      onConfirm={async () => {
        try { await api(`/domains/${domain}?files=${files ? 1 : 0}`, { method: 'DELETE' }); toast(`${domain} removed`); onDone(); }
        catch (e) { toast(e.message, 'bad'); throw e; }
      }}>
      <label className="check"><input type="checkbox" checked={files} onChange={e => setFiles(e.target.checked)} /> Also delete all website files (cannot be undone)</label>
      <p className="muted small">Backups in /var/backups/hostpanel/{domain} are kept.</p>
    </Confirm>
  );
}

function Logs({ domain, type: t0, onClose }) {
  const [type, setType] = useState(t0); const [d, setD] = useState(null);
  useEffect(() => { setD(null); api(`/domains/${domain}/logs?type=${type}`).then(setD).catch(e => setD({ lines: e.message })); }, [type]);
  return (
    <Modal title={`${domain} — ${type} log`} onClose={onClose} wide>
      <div className="tabs">{['error', 'access'].map(x => <button key={x} className={x === type ? 'active' : ''} onClick={() => setType(x)}>{x}</button>)}</div>
      <pre className="log">{d ? (d.lines || 'Log is empty.') : 'Loading…'}</pre>
    </Modal>
  );
}
