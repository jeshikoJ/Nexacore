import React, { useEffect, useState } from 'react';
import { api, fmtBytes } from '../api.js';
import { Modal, Confirm, useUI, Copy, Bar } from '../ui.jsx';

export default function Ftp() {
  const { toast } = useUI();
  const [data, setData] = useState(null);
  const [modal, setModal] = useState(null);
  const load = () => api('/ftp').then(setData).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;
  if (data.status === 'not installed') return <section className="card empty">Pure-FTPd is not installed. Re-run <code>bash install.sh</code> on the server.</section>;

  return (
    <>
      <div className="grid-2">
        <section className="card">
          <h2>Add FTP account <span className={'pill ' + (data.status === 'active' ? 'ok' : 'bad')}>pure-ftpd {data.status}</span></h2>
          <AddForm data={data} onDone={r => { setModal({ type: 'created', ...r }); load(); }} />
        </section>
        <section className="card">
          <h2>Configure FTP client</h2>
          <div className="kv">
            <span>Server</span><b>{data.host}</b>
            <span>Port</span><b>21</b>
            <span>Encryption</span><b>Use explicit FTP over TLS (FTPES)</b>
            <span>Username</span><b>full login, e.g. user@domain.com</b>
            <span>Passive ports</span><b>{data.settings.passive}</b>
          </div>
          <p className="muted small">FileZilla: Site Manager → Protocol "FTP", Encryption "Require explicit FTP over TLS", accept the certificate on first connect.</p>
        </section>
      </div>
      <section className="card flush"><table className="tbl">
        <thead><tr><th>Login</th><th>Directory</th><th style={{ width: '25%' }}>Usage / Quota</th><th></th></tr></thead>
        <tbody>
          {data.accounts.length === 0 && <tr><td colSpan="4" className="empty">No FTP accounts.</td></tr>}
          {data.accounts.map(acc => <tr key={acc.login}>
            <td><b>{acc.login}</b></td>
            <td><code className="small">/var/www/{acc.domain}/{acc.dir}</code></td>
            <td>{acc.quotaMB ? <Bar label="" used={acc.used} total={acc.quotaMB * 1048576} fmt={fmtBytes} /> : <span className="muted">{fmtBytes(acc.used)} / ∞</span>}</td>
            <td className="actions">
              <button className="btn sm ghost" onClick={() => setModal({ type: 'password', login: acc.login })}>Password</button>
              <button className="btn sm ghost" onClick={() => setModal({ type: 'quota', login: acc.login, quotaMB: acc.quotaMB })}>Quota</button>
              <button className="btn sm danger-ghost" onClick={() => setModal({ type: 'delete', login: acc.login })}>Delete</button>
            </td></tr>)}
        </tbody></table></section>

      {modal?.type === 'created' && <Modal title="FTP account created" onClose={() => setModal(null)}>
        <div className="secret"><div>Host: <code>{modal.host}</code> port <code>21</code> (FTPES)</div><div>Login: <code>{modal.login}</code></div>
          <div>Password: <code>{modal.password}</code> <Copy text={modal.password} /></div><div>Directory: <code>{modal.dir}</code></div></div>
        <p className="muted small">Save the password now.</p></Modal>}
      {modal?.type === 'password' && <PassModal login={modal.login} onClose={() => setModal(null)} />}
      {modal?.type === 'quota' && <QuotaModal {...modal} onClose={() => setModal(null)} onDone={load} />}
      {modal?.type === 'delete' && <Confirm title={`Delete ${modal.login}?`} danger confirmLabel="Delete" message="The FTP login is removed. Files are kept." onClose={() => setModal(null)}
        onConfirm={async () => { try { await api(`/ftp/${encodeURIComponent(modal.login)}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
    </>
  );
}

function AddForm({ data, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState({ user: '', domain: data.domains[0] || '', dir: 'public_html', password: '', quotaMB: 0 });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const go = async e => { e.preventDefault(); try { onDone(await api('/ftp', { method: 'POST', body: f })); setF({ ...f, user: '', password: '' }); } catch (e) { toast(e.message, 'bad'); } };
  if (!data.domains.length) return <p className="muted">Add a domain first.</p>;
  return <form onSubmit={go}>
    <label>Login<div className="inline"><input value={f.user} onChange={set('user')} placeholder="designer" required /><span className="muted suffix">@</span>
      <select value={f.domain} onChange={set('domain')}>{data.domains.map(d => <option key={d}>{d}</option>)}</select></div></label>
    <label>Directory (inside /var/www/{f.domain}/)<input value={f.dir} onChange={set('dir')} /></label>
    <div className="grid-2 tight">
      <label>Password<input value={f.password} onChange={set('password')} placeholder="leave blank to generate" /></label>
      <label>Quota MB (0 = unlimited)<input type="number" min="0" value={f.quotaMB} onChange={set('quotaMB')} /></label>
    </div>
    <div className="row-end"><button className="btn primary">Create FTP account</button></div>
  </form>;
}

function PassModal({ login, onClose }) {
  const { toast } = useUI();
  const [p, setP] = useState(''); const [res, setRes] = useState(null);
  return <Modal title={`Password — ${login}`} onClose={onClose}>{res ? <div className="secret">New password: <code>{res.password}</code> <Copy text={res.password} /></div> :
    <form onSubmit={async e => { e.preventDefault(); try { setRes(await api(`/ftp/${encodeURIComponent(login)}/password`, { method: 'POST', body: { password: p || undefined } })); } catch (e) { toast(e.message, 'bad'); } }}>
      <label>New password<input value={p} onChange={e => setP(e.target.value)} placeholder="leave blank to generate" /></label>
      <div className="row-end"><button className="btn primary">Change</button></div></form>}</Modal>;
}

function QuotaModal({ login, quotaMB, onClose, onDone }) {
  const { toast } = useUI();
  const [q, setQ] = useState(quotaMB);
  return <Modal title={`Quota — ${login}`} onClose={onClose}><form onSubmit={async e => { e.preventDefault(); try { await api(`/ftp/${encodeURIComponent(login)}/quota`, { method: 'POST', body: { quotaMB: q } }); onClose(); onDone(); } catch (e) { toast(e.message, 'bad'); } }}>
    <label>Quota MB (0 = unlimited)<input type="number" min="0" value={q} onChange={e => setQ(e.target.value)} /></label>
    <div className="row-end"><button className="btn primary">Save</button></div></form></Modal>;
}
