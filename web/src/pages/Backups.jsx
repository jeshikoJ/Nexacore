import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUI } from '../ui.jsx';
import { BackupsModal } from './WordPress.jsx';

export default function Backups() {
  const { toast, runJob } = useUI();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  const load = () => api('/wordpress/schedules').then(d => setRows(d.schedules)).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!rows) return <div className="center"><span className="spinner" /></div>;

  const save = async (r, patch) => {
    const next = { ...r, ...patch };
    setRows(rows.map(x => (x.domain === r.domain ? next : x)));
    try { await api('/wordpress/schedules', { method: 'POST', body: { domain: r.domain, freq: next.freq, hour: next.hour ?? 2, keep: next.keep ?? 7 } }); toast(`${r.domain}: ${next.freq === 'off' ? 'schedule off' : `${next.freq} at ${String(next.hour ?? 2).padStart(2, '0')}:00, keep ${next.keep ?? 7}`}`); }
    catch (e) { toast(e.message, 'bad'); load(); }
  };
  const now = async d => { try { const r = await api('/wordpress/backup', { method: 'POST', body: { domain: d } }); await runJob(r.job, `Backup ${d}`); load(); } catch (e) { toast(e.message, 'bad'); } };

  return (
    <>
      <p className="muted">Backups contain the site's files (public_html) and, for WordPress sites, the database. Stored in <code>/var/backups/hostpanel/&lt;domain&gt;</code> using server time.</p>
      <section className="card flush">
        <table className="tbl">
          <thead><tr><th>Domain</th><th>Schedule</th><th>Hour</th><th>Keep</th><th>Last run</th><th></th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan="6" className="empty">No domains.</td></tr>}
            {rows.map(r => (
              <tr key={r.domain}>
                <td><b>{r.domain}</b></td>
                <td><select value={r.freq} onChange={e => save(r, { freq: e.target.value })}><option value="off">Off</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></td>
                <td><select disabled={r.freq === 'off'} value={r.hour ?? 2} onChange={e => save(r, { hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></td>
                <td><select disabled={r.freq === 'off'} value={r.keep ?? 7} onChange={e => save(r, { keep: Number(e.target.value) })}>{[3, 5, 7, 14, 30].map(k => <option key={k} value={k}>{k}</option>)}</select></td>
                <td className="muted small">{r.last ? new Date(r.last).toLocaleString() : '—'}</td>
                <td className="actions">
                  <button className="btn sm" onClick={() => now(r.domain)}>Backup now</button>
                  <button className="btn sm ghost" onClick={() => setOpen(r.domain)}>Backups ({r.count})</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {open && <BackupsModal domain={open} onClose={() => { setOpen(null); load(); }} />}
    </>
  );
}
