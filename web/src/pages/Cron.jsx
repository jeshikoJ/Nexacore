import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, Confirm, useUI } from '../ui.jsx';

export default function Cron() {
  const { toast } = useUI();
  const [data, setData] = useState(null);
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  const [out, setOut] = useState(null);
  const [email, setEmail] = useState('');
  const load = () => api('/cron').then(d => { setData(d); setEmail(d.email); }).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;

  const save = async j => {
    try { if (j.id) await api(`/cron/${j.id}`, { method: 'PUT', body: j }); else await api('/cron', { method: 'POST', body: j }); toast('Saved'); setEdit(null); load(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  const runNow = async j => { setOut({ job: j, output: null }); try { setOut({ job: j, output: (await api(`/cron/${j.id}/run`, { method: 'POST' })).output }); } catch (e) { setOut({ job: j, output: e.message }); } };
  const firstUser = Object.keys(data.owners).find(u => u !== 'root') || 'root';

  return (
    <>
      <div className="grid-2">
        <section className="card">
          <h2>Cron email</h2>
          <p className="muted small">Output of cron jobs is emailed here. Leave empty to send nothing (or add <code>&gt;/dev/null 2&gt;&amp;1</code> to a command).</p>
          <div className="inline"><input value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" />
            <button className="btn" onClick={async () => { try { await api('/cron/email', { method: 'POST', body: { email } }); toast('Saved'); } catch (e) { toast(e.message, 'bad'); } }}>Update email</button></div>
        </section>
        <section className="card">
          <h2>Add a cron job</h2>
          <p className="muted small">WordPress example: <code>cd /var/www/example.com/public_html && wp cron event run --due-now</code><br />PHP script: <code>/usr/bin/php8.3 /var/www/example.com/public_html/cron.php</code></p>
          <button className="btn primary" onClick={() => setEdit({ user: firstUser, schedule: '*/15 * * * *', command: '', enabled: true })}>+ Add cron job</button>
        </section>
      </div>
      <section className="card flush"><table className="tbl">
        <thead><tr><th>Schedule</th><th>Runs as</th><th>Command</th><th></th></tr></thead>
        <tbody>
          {data.jobs.length === 0 && <tr><td colSpan="4" className="empty">No cron jobs.</td></tr>}
          {data.jobs.map(j => <tr key={j.id} style={{ opacity: j.enabled ? 1 : 0.5 }}>
            <td><code>{j.schedule}</code>{!j.enabled && <span className="pill">paused</span>}</td>
            <td>{j.label}</td>
            <td className="wrap-cell"><code className="small">{j.command}</code>{j.note && <div className="muted small">{j.note}</div>}</td>
            <td className="actions">
              <button className="btn sm ghost" onClick={() => runNow(j)}>Run now</button>
              <button className="btn sm ghost" onClick={() => save({ ...j, enabled: !j.enabled })}>{j.enabled ? 'Pause' : 'Resume'}</button>
              <button className="btn sm ghost" onClick={() => setEdit(j)}>Edit</button>
              <button className="btn sm danger-ghost" onClick={() => setDel(j)}>Delete</button>
            </td></tr>)}
        </tbody></table></section>
      {edit && <JobModal job={edit} data={data} onClose={() => setEdit(null)} onSave={save} />}
      {del && <Confirm title="Delete cron job?" danger confirmLabel="Delete" message={del.command} onClose={() => setDel(null)}
        onConfirm={async () => { try { await api(`/cron/${del.id}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
      {out && <Modal title="Output" onClose={() => setOut(null)} wide><pre className="log">{out.output === null ? 'Running…' : out.output || '(no output)'}</pre></Modal>}
    </>
  );
}

function JobModal({ job, data, onClose, onSave }) {
  const [f, setF] = useState(job);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return <Modal title={job.id ? 'Edit cron job' : 'Add cron job'} onClose={onClose}><form onSubmit={e => { e.preventDefault(); onSave(f); }}>
    <label>Common settings<select value="" onChange={e => e.target.value && setF({ ...f, schedule: e.target.value })}>
      <option value="">— choose —</option>{data.presets.map(([l, s]) => <option key={s} value={s}>{l} ({s})</option>)}</select></label>
    <label>Schedule (minute hour day month weekday)<input value={f.schedule} onChange={set('schedule')} required /></label>
    <label>Run as<select value={f.user} onChange={set('user')}>{Object.entries(data.owners).map(([u, l]) => <option key={u} value={u}>{l} ({u})</option>)}</select></label>
    <label>Command<textarea rows={3} value={f.command} onChange={set('command')} required /></label>
    <label>Note (optional)<input value={f.note || ''} onChange={set('note')} /></label>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
  </form></Modal>;
}
