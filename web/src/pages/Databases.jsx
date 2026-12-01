import React, { useEffect, useState } from 'react';
import { api, fmtBytes, openPhpMyAdmin } from '../api.js';
import { Modal, Confirm, useUI, Copy } from '../ui.jsx';

export default function Databases() {
  const { toast } = useUI();
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const [del, setDel] = useState(null);
  const [cred, setCred] = useState(null);
  const load = () => api('/databases').then(setData).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;

  const resetPass = async name => { try { setCred({ ...(await api(`/databases/${name}/password`, { method: 'POST', body: {} })), name }); } catch (e) { toast(e.message, 'bad'); } };

  return (
    <>
      <div className="toolbar">
        <p className="muted">MariaDB databases. Log in to phpMyAdmin with a database user and its password.</p>
        <div className="actions">
          <button className="btn" onClick={openPhpMyAdmin}>Open phpMyAdmin ↗</button>
          <button className="btn primary" onClick={() => setAdding(true)}>+ New database</button>
        </div>
      </div>
      <section className="card flush">
        <table className="tbl">
          <thead><tr><th>Database</th><th>User</th><th>Domain</th><th>Size</th><th></th></tr></thead>
          <tbody>
            {data.databases.length === 0 && <tr><td colSpan="5" className="empty">No databases.</td></tr>}
            {data.databases.map(d => (
              <tr key={d.name}>
                <td><b>{d.name}</b></td><td>{d.user || <span className="muted">—</span>}</td><td>{d.domain || <span className="muted">—</span>}</td><td>{fmtBytes(d.size)}</td>
                <td className="actions">
                  {d.user && <button className="btn sm ghost" onClick={() => resetPass(d.name)}>New password</button>}
                  <button className="btn sm danger-ghost" onClick={() => setDel(d.name)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {adding && <AddDb onClose={() => setAdding(false)} onDone={r => { setCred(r); load(); }} />}
      {del && <Confirm title={`Delete ${del}?`} danger confirmLabel="Delete" message="The database and its user are permanently deleted." onClose={() => setDel(null)}
        onConfirm={async () => { try { await api(`/databases/${del}`, { method: 'DELETE' }); toast('Deleted'); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
      {cred && <Modal title="Database credentials" onClose={() => setCred(null)}>
        <div className="secret">
          <div>Database: <code>{cred.name}</code></div><div>Host: <code>localhost</code></div>
          <div>User: <code>{cred.user}</code></div><div>Password: <code>{cred.password}</code> <Copy text={cred.password} /></div>
        </div>
        <p className="muted small">Save this password now — it is not shown again.</p>
      </Modal>}
      <RemoteMysql />
    </>
  );
}

function AddDb({ onClose, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState({ name: '', user: '', password: '' }); const [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault(); setBusy(true);
    try { const r = await api('/databases', { method: 'POST', body: { name: f.name, user: f.user || undefined, password: f.password || undefined } }); onClose(); onDone(r); }
    catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  return (
    <Modal title="New database" onClose={onClose}>
      <form onSubmit={submit}>
        <label>Database name<input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="shop_db" required autoFocus /></label>
        <label>Username<input value={f.user} onChange={e => setF({ ...f, user: e.target.value })} placeholder="same as database name" /></label>
        <label>Password<input value={f.password} onChange={e => setF({ ...f, password: e.target.value })} placeholder="leave blank to generate" /></label>
        <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>Create</button></div>
      </form>
    </Modal>
  );
}

function RemoteMysql() {
  const { toast } = useUI();
  const [d, setD] = useState(null);
  const [host, setHost] = useState('');
  const load = () => api('/databases/remote/hosts').then(setD).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); if (location.hash.endsWith('/remote')) setTimeout(() => document.getElementById('remote-mysql')?.scrollIntoView({ behavior: 'smooth' }), 300); }, []);
  if (!d) return null;
  return (
    <section className="card" id="remote-mysql">
      <h2>Remote MySQL®</h2>
      <p className="muted small">Allow a computer or app server to connect to MySQL on <code>{d.serverIp}:3306</code> with your database users. MySQL is only exposed to the IPs listed here. Your IP: <code>{d.yourIp}</code></p>
      <div className="inline"><input value={host} onChange={e => setHost(e.target.value)} placeholder="Remote IP, e.g. 203.0.113.10" style={{ maxWidth: 280 }} />
        <button className="btn primary" onClick={async () => { try { const r = await api('/databases/remote/hosts', { method: 'POST', body: { host } }); toast(r.note); setHost(''); load(); } catch (e) { toast(e.message, 'bad'); } }}>Add host</button></div>
      {d.hosts.length > 0 && <ul className="svc">{d.hosts.map(h => <li key={h.host}><code>{h.host}</code><span className="muted small">{new Date(h.created).toLocaleDateString()}</span>
        <button className="btn sm danger-ghost" onClick={async () => { try { await api(`/databases/remote/hosts/${encodeURIComponent(h.host)}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); } }}>Remove</button></li>)}</ul>}
    </section>
  );
}
