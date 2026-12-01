import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUI } from '../ui.jsx';

export default function Settings() {
  const { toast } = useUI();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [jobs, setJobs] = useState([]);
  useEffect(() => { api('/jobs').then(d => setJobs(d.jobs)).catch(() => {}); }, []);
  const save = async e => {
    e.preventDefault();
    if (f.next !== f.again) return toast('Passwords do not match', 'bad');
    try { await api('/auth/password', { method: 'POST', body: { current: f.current, next: f.next } }); toast('Password changed'); setF({ current: '', next: '', again: '' }); }
    catch (e) { toast(e.message, 'bad'); }
  };
  return (
    <div className="grid-2">
      <section className="card">
        <h2>Change admin password</h2>
        <form onSubmit={save}>
          <label>Current password<input type="password" value={f.current} onChange={e => setF({ ...f, current: e.target.value })} required /></label>
          <label>New password (min 10)<input type="password" value={f.next} onChange={e => setF({ ...f, next: e.target.value })} required /></label>
          <label>Repeat new password<input type="password" value={f.again} onChange={e => setF({ ...f, again: e.target.value })} required /></label>
          <button className="btn primary">Update password</button>
        </form>
      </section>
      <section className="card">
        <h2>Recent tasks</h2>
        {jobs.length === 0 ? <p className="muted">No tasks since the panel started.</p> :
          <ul className="svc">{jobs.map(j => <li key={j.id}><span className={'dot ' + (j.status === 'done' ? 'ok' : j.status === 'failed' ? 'bad' : 'warn')} />{j.title}<span className="muted small">{new Date(j.started).toLocaleString()}</span></li>)}</ul>}
      </section>
    </div>
  );
}
