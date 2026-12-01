import React, { useEffect, useState } from 'react';
import { api, fmtBytes } from '../api.js';
import { Modal, Confirm, useUI, Copy } from '../ui.jsx';

export default function Mongo() {
  const { toast, runJob } = useUI();
  const [data, setData] = useState(null);
  const [modal, setModal] = useState(null);
  const load = () => api('/mongo').then(setData).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;

  const job = async (path, body, title) => { try { const r = await api(path, { method: 'POST', body }); await runJob(r.job, title); load(); } catch (e) { toast(e.message, 'bad'); } };
  const ctl = async a => { try { await api(`/mongo/${a}`, { method: 'POST' }); load(); } catch (e) { toast(e.message, 'bad'); } };

  if (data.status === 'not installed') return (
    <section className="card">
      <h2>MongoDB</h2>
      <p>Installs MongoDB 8.0 from the official repository, listening on 127.0.0.1 only, with authentication enabled.</p>
      {!data.cpuOk && <p className="err">This CPU does not report AVX. MongoDB 5+ will not start — ask your VPS provider to enable AVX (host CPU passthrough).</p>}
      <button className="btn primary" onClick={() => job('/mongo/install', {}, 'Install MongoDB')}>Install MongoDB</button>
    </section>
  );

  return (
    <>
      <div className="toolbar">
        <div className="actions">
          <span className={'pill ' + (data.status === 'active' ? 'ok' : 'bad')}>mongod {data.status}</span>
          {data.version && <span className="muted">v{data.version} · 127.0.0.1:27017</span>}
        </div>
        <div className="actions wrap">
          <button className="btn sm ghost" onClick={() => ctl('restart')}>Restart</button>
          {data.status === 'active' ? <button className="btn sm ghost" onClick={() => ctl('stop')}>Stop</button> : <button className="btn sm ghost" onClick={() => ctl('start')}>Start</button>}
          <button className="btn sm danger-ghost" onClick={() => setModal({ type: 'uninstall' })}>Uninstall</button>
          <button className="btn primary" disabled={data.status !== 'active'} onClick={() => setModal({ type: 'create' })}>+ New database</button>
        </div>
      </div>
      {data.error && <p className="err">{data.error}</p>}
      <section className="card flush">
        <table className="tbl">
          <thead><tr><th>Database</th><th>Users</th><th>Collections</th><th>Size</th><th></th></tr></thead>
          <tbody>
            {data.databases.length === 0 && <tr><td colSpan="5" className="empty">No databases.</td></tr>}
            {data.databases.map(d => (
              <tr key={d.name}>
                <td><b>{d.name}</b></td>
                <td>{d.users.map(u => <span key={u} className="chip sm">{u}
                  <button className="btn sm danger-ghost" onClick={async () => { try { await api(`/mongo/databases/${d.name}/users/${u}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); } }}>×</button></span>)}</td>
                <td>{d.collections}</td><td>{fmtBytes(d.size)}</td>
                <td className="actions">
                  <button className="btn sm ghost" onClick={() => setModal({ type: 'user', db: d.name })}>Add user / password</button>
                  <button className="btn sm ghost" onClick={() => job(`/mongo/databases/${d.name}/backup`, {}, `mongodump ${d.name}`)}>Backup</button>
                  <button className="btn sm danger-ghost" onClick={() => setModal({ type: 'drop', db: d.name })}>Drop</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="muted small">Backups are saved to /var/backups/hostpanel/_mongodb. Admin credentials: /root/hostpanel-mongo-admin.txt. For remote GUI access (Compass), use an SSH tunnel: <code>ssh -L 27017:127.0.0.1:27017 root@{location.hostname}</code></p>

      {modal?.type === 'create' && <CreateDb onClose={() => setModal(null)} onDone={r => { setModal({ type: 'creds', ...r }); load(); }} />}
      {modal?.type === 'user' && <UserModal db={modal.db} onClose={() => setModal(null)} onDone={r => { setModal({ type: 'creds', ...r }); load(); }} />}
      {modal?.type === 'creds' && <Modal title="MongoDB credentials" onClose={() => setModal(null)}>
        <div className="secret"><div>Database: <code>{modal.db}</code></div><div>User: <code>{modal.user}</code></div>
          <div>Password: <code>{modal.password}</code> <Copy text={modal.password} /></div>
          <div className="wrap-cell">URI: <code className="small">{modal.uri}</code> <Copy text={modal.uri} /></div></div>
        <p className="muted small">Use this URI as MONGODB_URI in your Node.js app's environment variables.</p></Modal>}
      {modal?.type === 'drop' && <Confirm title={`Drop ${modal.db}?`} danger confirmLabel="Drop" message="The database and its users are deleted permanently." onClose={() => setModal(null)}
        onConfirm={async () => { try { await api(`/mongo/databases/${modal.db}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
      {modal?.type === 'uninstall' && <Uninstall onClose={() => setModal(null)} onRun={purge => { setModal(null); job('/mongo/uninstall', { purgeData: purge }, 'Remove MongoDB'); }} />}
    </>
  );
}

function CreateDb({ onClose, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState({ name: '', user: '', password: '' });
  const go = async e => { e.preventDefault(); try { onDone(await api('/mongo/databases', { method: 'POST', body: f })); } catch (e) { toast(e.message, 'bad'); } };
  return <Modal title="New MongoDB database" onClose={onClose}><form onSubmit={go}>
    <label>Database name<input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="myapp" required autoFocus /></label>
    <label>Username<input value={f.user} onChange={e => setF({ ...f, user: e.target.value })} placeholder="same as database" /></label>
    <label>Password<input value={f.password} onChange={e => setF({ ...f, password: e.target.value })} placeholder="leave blank to generate" /></label>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Create</button></div>
  </form></Modal>;
}

function UserModal({ db, onClose, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState({ user: '', password: '', readOnly: false });
  const go = async e => { e.preventDefault(); try { onDone(await api(`/mongo/databases/${db}/users`, { method: 'POST', body: f })); } catch (e) { toast(e.message, 'bad'); } };
  return <Modal title={`User for ${db}`} onClose={onClose}><form onSubmit={go}>
    <label>Username (existing user = change password)<input value={f.user} onChange={e => setF({ ...f, user: e.target.value })} required autoFocus /></label>
    <label>Password<input value={f.password} onChange={e => setF({ ...f, password: e.target.value })} placeholder="leave blank to generate" /></label>
    <label className="check"><input type="checkbox" checked={f.readOnly} onChange={e => setF({ ...f, readOnly: e.target.checked })} /> Read-only (new users)</label>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
  </form></Modal>;
}

function Uninstall({ onClose, onRun }) {
  const [purge, setPurge] = useState(false);
  return <Modal title="Uninstall MongoDB?" onClose={onClose}>
    <label className="check"><input type="checkbox" checked={purge} onChange={e => setPurge(e.target.checked)} /> Also delete all data in /var/lib/mongodb</label>
    <div className="row-end"><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn danger" onClick={() => onRun(purge)}>Uninstall</button></div>
  </Modal>;
}
