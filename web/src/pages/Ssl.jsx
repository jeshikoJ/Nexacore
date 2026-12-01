import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUI } from '../ui.jsx';

export default function Ssl({ me }) {
  const { toast, runJob } = useUI();
  const [data, setData] = useState(null);
  const [email, setEmail] = useState('');
  const [host, setHost] = useState('');
  const load = () => api('/ssl').then(d => { setData(d); setEmail(d.email); setHost(d.panelHost); }).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;

  const job = async (path, body, title) => { try { const r = await api(path, { method: 'POST', body }); await runJob(r.job, title); load(); } catch (e) { toast(e.message, 'bad'); } };
  const saveEmail = async () => { try { await api('/ssl/settings', { method: 'POST', body: { email } }); toast('Saved'); } catch (e) { toast(e.message, 'bad'); } };

  return (
    <>
      <div className="grid-2">
        <section className="card">
          <h2>Let's Encrypt</h2>
          <label>Notification email (expiry warnings)<div className="inline"><input value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /><button className="btn" onClick={saveEmail}>Save</button></div></label>
          <label className="check"><input type="checkbox" checked={data.autoSsl} onChange={async e => { try { await api('/ssl/settings', { method: 'POST', body: { autoSsl: e.target.checked } }); load(); } catch (er) { toast(er.message, 'bad'); } }} /> <b>Auto-SSL</b>: secure every domain automatically (new domains within a minute of their DNS pointing here)</label>
          <p className="muted small">Certificates renew automatically every 60–90 days.</p>
          <button className="btn primary" onClick={() => job('/ssl/issue-all', {}, 'SSL for all domains')}>Secure all domains</button>
        </section>
        <section className="card">
          <h2>Panel certificate</h2>
          <p className="muted small">Create an A record (e.g. <code>panel.yourdomain.com → {data.serverIp}</code>), then secure the panel so the browser warning goes away.</p>
          <label>Panel hostname<div className="inline"><input value={host} onChange={e => setHost(e.target.value)} placeholder="panel.yourdomain.com" />
            <button className="btn" onClick={() => job('/ssl/panel', { host }, `Panel SSL for ${host}`)}>Secure panel</button></div></label>
          {data.panelHost && <p className="small">Current: <a href={`https://${data.panelHost}:${me.panelPort}`}>https://{data.panelHost}:{me.panelPort}</a></p>}
        </section>
      </div>
      <section className="card flush">
        <table className="tbl">
          <thead><tr><th>Domain</th><th>DNS → {data.serverIp}</th><th>Certificate</th><th>Expires</th><th></th></tr></thead>
          <tbody>
            {data.domains.length === 0 && <tr><td colSpan="5" className="empty">No domains.</td></tr>}
            {data.domains.map(d => (
              <tr key={d.domain}>
                <td><b>{d.domain}</b></td>
                <td><span className={'pill ' + (d.dns ? 'ok' : 'bad')}>{d.domain}</span> <span className={'pill ' + (d.dnsWww ? 'ok' : 'warn')}>www</span></td>
                <td>{d.cert ? <span className="pill ok">{d.cert.issuer.replace(/^(O|CN)=/, '')}</span> : data.autoSsl ? <span className="muted small" title={data.autoSslState[d.domain]?.error || ''}>{data.autoSslState[d.domain]?.error ? 'Auto-SSL waiting: ' + data.autoSslState[d.domain].error.slice(0, 60) : 'Auto-SSL pending'}</span> : <span className="muted">None</span>}</td>
                <td>{d.cert?.validTo ? new Date(d.cert.validTo).toLocaleDateString() : '—'}</td>
                <td className="actions"><button className="btn sm" disabled={!d.dns} title={d.dns ? '' : 'DNS must point to this server first'}
                  onClick={() => job('/ssl/issue', { domain: d.domain }, `SSL for ${d.domain}`)}>{d.cert ? 'Re-issue' : 'Issue SSL'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
