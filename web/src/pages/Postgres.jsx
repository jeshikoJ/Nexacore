import React, { useEffect, useState } from 'react';
import { api, fmtBytes } from '../api.js';
import { Modal, Confirm, useUI, Copy } from '../ui.jsx';

export default function Postgres() {
  const { toast, runJob } = useUI();
  const [d, setD] = useState(null);
  const [modal, setModal] = useState(null);
  const load = () => api('/postgres').then(setD).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!d) return <div className="center"><span className="spinner" /></div>;
  const job = async (path, title) => { try { const r = await api(path, { method: 'POST' }); await runJob(r.job, title); load(); } catch (e) { toast(e.message, 'bad'); } };

  if (d.status === 'not installed') return <section className="card">
    <h2>PostgreSQL</h2><p>Install PostgreSQL (localhost only). Manage it here or with Adminer.</p>
    <button className="btn primary" onClick={() => job('/postgres/install', 'Install PostgreSQL')}>Install PostgreSQL</button></section>;

  return (
    <>
      <div className="toolbar">
        <div className="actions"><span className={'pill ' + (d.status === 'active' ? 'ok' : 'bad')}>postgresql {d.status}</span>{d.version && <span className="muted">v{d.version} · 127.0.0.1:5432</span>}</div>
        <div className="actions">
          {d.adminer && <a className="btn" href={d.adminer} target="_blank" rel="noreferrer">Open Adminer ↗</a>}
          <button className="btn primary" disabled={d.status !== 'active'} onClick={() => setModal({ type: 'create' })}>+ New database</button>
        </div>
      </div>
      <section className="card flush"><table className="tbl">
        <thead><tr><th>Database</th><th>Owner</th><th>Size</th><th></th></tr></thead>
        <tbody>{d.databases.length === 0 ? <tr><td colSpan="4" className="empty">No databases.</td></tr> : d.databases.map(db =>
          <tr key={db.name}><td><b>{db.name}</b></td><td>{db.owner}</td><td>{fmtBytes(db.size)}</td>
            <td className="actions">
              <button className="btn sm ghost" onClick={() => setModal({ type: 'grant', db: db.name })}>Add user</button>
              <button className="btn sm ghost" onClick={() => job(`/postgres/databases/${db.name}/backup`, `pg_dump ${db.name}`)}>Backup</button>
              <button className="btn sm danger-ghost" onClick={() => setModal({ type: 'drop', db: db.name })}>Delete</button>
            </td></tr>)}</tbody>
      </table></section>
      <h3 className="sub">Users</h3>
      <section className="card flush"><table className="tbl">
        <tbody>{d.users.length === 0 ? <tr><td className="empty">No users.</td></tr> : d.users.map(u =>
          <tr key={u}><td><b>{u}</b></td><td className="actions">
            <button className="btn sm ghost" onClick={async () => { try { setModal({ type: 'creds', ...(await api(`/postgres/users/${u}/password`, { method: 'POST', body: {} })) }); } catch (e) { toast(e.message, 'bad'); } }}>New password</button>
            <button className="btn sm danger-ghost" onClick={async () => { try { await api(`/postgres/users/${u}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); } }}>Delete</button>
          </td></tr>)}</tbody>
      </table></section>
      <p className="muted small">Adminer login: System "PostgreSQL", Server <code>localhost</code>, your database user and password. Backups go to /var/backups/hostpanel/_postgres.</p>

      {modal?.type === 'create' && <CreateDb onClose={() => setModal(null)} onDone={r => { setModal({ type: 'creds', ...r }); load(); }} />}
      {modal?.type === 'grant' && <Grant db={modal.db} onClose={() => setModal(null)} onDone={r => { setModal({ type: 'creds', ...r }); load(); }} />}
      {modal?.type === 'creds' && <Modal title="PostgreSQL credentials" onClose={() => setModal(null)}>
        <div className="secret">{modal.db && <div>Database: <code>{modal.db}</code></div>}<div>User: <code>{modal.user}</code></div>
          <div>Password: <code>{modal.password}</code> <Copy text={modal.password} /></div>{modal.uri && <div className="wrap-cell">URI: <code className="small">{modal.uri}</code></div>}</div>
        <p className="muted small">Save the password now.</p></Modal>}
      {modal?.type === 'drop' && <Confirm title={`Delete ${modal.db}?`} danger confirmLabel="Delete" message="The database is deleted permanently (open connections are closed)." onClose={() => setModal(null)}
        onConfirm={async () => { try { await api(`/postgres/databases/${modal.db}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
    </>
  );
}

function CreateDb({ onClose, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState({ name: '', user: '', password: '' });
  return <Modal title="New PostgreSQL database" onClose={onClose}><form onSubmit={async e => { e.preventDefault(); try { onDone(await api('/postgres/databases', { method: 'POST', body: f })); } catch (e) { toast(e.message, 'bad'); } }}>
    <label>Database name<input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} required autoFocus /></label>
    <label>Owner (user)<input value={f.user} onChange={e => setF({ ...f, user: e.target.value })} placeholder="same as database" /></label>
    <label>Password<input value={f.password} onChange={e => setF({ ...f, password: e.target.value })} placeholder="leave blank to generate" /></label>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Create</button></div>
  </form></Modal>;
}

function Grant({ db, onClose, onDone }) {
  const { toast } = useUI();
  const [user, setUser] = useState('');
  return <Modal title={`Add user to ${db}`} onClose={onClose}><form onSubmit={async e => { e.preventDefault(); try { onDone(await api(`/postgres/databases/${db}/grant`, { method: 'POST', body: { user } })); } catch (e) { toast(e.message, 'bad'); } }}>
    <label>Username (new or existing)<input value={user} onChange={e => setUser(e.target.value)} required autoFocus /></label>
    <div className="row-end"><button className="btn primary">Grant all privileges</button></div>
  </form></Modal>;
}
