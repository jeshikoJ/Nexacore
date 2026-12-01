import React, { useEffect, useState } from 'react';
import { api, fmtBytes } from '../api.js';
import { useUI } from '../ui.jsx';
import { useDomains, DomainPicker, Tabs } from './common.jsx';

const TABS = [['visitors', 'Visitors'], ['errors', 'Errors'], ['bandwidth', 'Bandwidth'], ['raw', 'Raw Access'], ['report', 'GoAccess Stats'], ['resources', 'Resource Usage']];

export default function Metrics({ tab = 'visitors' }) {
  const [domain, setDomain, domains] = useDomains();
  if (!domains) return <div className="center"><span className="spinner" /></div>;
  return (
    <>
      {tab !== 'resources' && domains.length > 0 && <div className="toolbar"><DomainPicker domains={domains} value={domain} onChange={setDomain} /></div>}
      <Tabs tabs={TABS} active={tab} base="metrics" />
      {tab === 'resources' ? <Resources /> : !domain ? <section className="card empty">Add a domain first.</section> : <>
        {tab === 'visitors' && <Visitors key={domain} domain={domain} />}
        {tab === 'errors' && <Errors key={domain} domain={domain} />}
        {tab === 'bandwidth' && <Bandwidth key={domain} domain={domain} />}
        {tab === 'raw' && <Raw key={domain} domain={domain} />}
        {tab === 'report' && <Report key={domain} domain={domain} />}
      </>}
    </>
  );
}

function useLoad(path) {
  const { toast } = useUI();
  const [d, setD] = useState(null);
  const load = () => api(path).then(setD).catch(e => { toast(e.message, 'bad'); setD({ error: e.message }); });
  useEffect(() => { load(); }, [path]);
  return [d, load];
}

function Visitors({ domain }) {
  const [d, load] = useLoad(`/metrics/${domain}/visitors`);
  const [q, setQ] = useState('');
  if (!d) return <div className="center"><span className="spinner" /></div>;
  const hits = (d.hits || []).filter(h => !q || `${h.ip} ${h.url} ${h.ua} ${h.status}`.toLowerCase().includes(q.toLowerCase()));
  return <>
    <div className="toolbar"><input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter by IP, URL, status, browser…" style={{ maxWidth: 360 }} /><button className="btn sm" onClick={load}>Refresh</button></div>
    <section className="card flush"><table className="tbl small-tbl">
      <thead><tr><th>Time</th><th>IP</th><th>Request</th><th>Status</th><th>Size</th><th>Referrer</th><th>Browser</th></tr></thead>
      <tbody>{hits.length === 0 ? <tr><td colSpan="7" className="empty">No visits logged yet.</td></tr> : hits.slice(0, 300).map((h, i) =>
        <tr key={i}><td className="nowrap">{h.time.split(' ')[0]}</td><td>{h.ip}</td><td className="wrap-cell"><b>{h.method}</b> {h.url}</td>
          <td><span className={'pill ' + (h.status < 300 ? 'ok' : h.status < 400 ? '' : h.status < 500 ? 'warn' : 'bad')}>{h.status}</span></td>
          <td>{fmtBytes(h.bytes)}</td><td className="wrap-cell muted">{h.ref === '-' ? '' : h.ref}</td><td className="wrap-cell muted">{h.ua.slice(0, 80)}</td></tr>)}</tbody>
    </table></section>
  </>;
}

function Errors({ domain }) {
  const [d, load] = useLoad(`/metrics/${domain}/errors`);
  if (!d) return <div className="center"><span className="spinner" /></div>;
  return <>
    <div className="toolbar"><p className="muted small">Latest 300 entries of the Nginx error log (newest first). PHP errors also appear here.</p><button className="btn sm" onClick={load}>Refresh</button></div>
    <pre className="log tall">{(d.lines || []).join('\n') || 'No errors logged. 🎉'}</pre>
  </>;
}

function Bandwidth({ domain }) {
  const [d] = useLoad(`/metrics/${domain}/bandwidth`);
  if (!d) return <div className="center"><span className="spinner" /> <span className="muted">Reading logs…</span></div>;
  const days = d.days || [];
  const max = Math.max(1, ...days.map(x => x.bytes));
  const total = days.reduce((s, x) => s + x.bytes, 0), hits = days.reduce((s, x) => s + x.hits, 0);
  return <>
    <div className="stat-row">
      <div className="card stat"><span className="muted">Bandwidth ({days.length} days)</span><strong>{fmtBytes(total)}</strong></div>
      <div className="card stat"><span className="muted">Requests</span><strong>{hits.toLocaleString()}</strong></div>
      <div className="card stat"><span className="muted">Avg / day</span><strong>{fmtBytes(days.length ? total / days.length : 0)}</strong></div>
      <div className="card stat"><span className="muted">Unique visitors (last day)</span><strong>{days.at(-1)?.visitors || 0}</strong></div>
    </div>
    <section className="card">
      <h2>Daily bandwidth</h2>
      {days.length === 0 ? <p className="muted">No traffic logged yet.</p> :
        <div className="bars">{days.map(x => <div key={x.day} className="bar-col" title={`${x.day}: ${fmtBytes(x.bytes)}, ${x.hits} requests, ${x.visitors} visitors`}>
          <div className="bar-v" style={{ height: Math.max(2, (x.bytes / max) * 160) }} /><span>{x.day.slice(5)}</span></div>)}</div>}
    </section>
    <div className="grid-3">
      <section className="card"><h2>Top pages</h2><ul className="svc">{(d.topPages || []).map(p => <li key={p.k}><span className="wrap-cell">{p.k}</span><span className="muted">{p.n}</span></li>)}</ul></section>
      <section className="card"><h2>Top referrers</h2><ul className="svc">{(d.topRefs || []).length ? d.topRefs.map(p => <li key={p.k}>{p.k}<span className="muted">{p.n}</span></li>) : <li className="muted">None</li>}</ul></section>
      <section className="card"><h2>Status codes</h2><ul className="svc">{Object.entries(d.codes || {}).sort().map(([c, n]) => <li key={c}><span className={'pill ' + (c < 300 ? 'ok' : c < 400 ? '' : c < 500 ? 'warn' : 'bad')}>{c}</span><span className="muted">{n}</span></li>)}</ul></section>
    </div>
  </>;
}

function Raw({ domain }) {
  const [d] = useLoad(`/metrics/${domain}/raw`);
  if (!d) return <div className="center"><span className="spinner" /></div>;
  return <section className="card flush"><table className="tbl">
    <thead><tr><th>Log file</th><th>Size</th><th>Last updated</th><th></th></tr></thead>
    <tbody>{(d.files || []).length === 0 ? <tr><td colSpan="4" className="empty">No logs yet.</td></tr> : d.files.map(f =>
      <tr key={f.name}><td><code>{f.name}</code></td><td>{fmtBytes(f.size)}</td><td className="muted small">{new Date(f.mtime).toLocaleString()}</td>
        <td className="actions"><a className="btn sm ghost" href={`/api/metrics/${domain}/raw/${f.name}`}>Download</a></td></tr>)}</tbody>
  </table></section>;
}

function Report({ domain }) {
  const { toast, runJob } = useUI();
  const gen = async () => { try { const r = await api(`/metrics/${domain}/report`, { method: 'POST' }); const j = await runJob(r.job, `GoAccess report — ${domain}`); if (j?.status === 'done') window.open(`/api/metrics/${domain}/report`, '_blank'); } catch (e) { toast(e.message, 'bad'); } };
  return <section className="card">
    <h2>GoAccess statistics</h2>
    <p className="muted">A full visual report (like Awstats): visitors, pages, referrers, browsers, operating systems, countries, crawlers, 404s and bandwidth, built from all of {domain}'s access logs (about 14 days).</p>
    <div className="actions" style={{ justifyContent: 'flex-start' }}>
      <button className="btn primary" onClick={gen}>Generate report</button>
      <a className="btn" href={`/api/metrics/${domain}/report`} target="_blank" rel="noreferrer">Open last report ↗</a>
    </div>
  </section>;
}

function Resources() {
  const [d, load] = useLoad('/metrics/resources/all');
  useEffect(() => { const t = setInterval(load, 5000); return () => clearInterval(t); }, []);
  if (!d) return <div className="center"><span className="spinner" /></div>;
  return <>
    <section className="card flush"><table className="tbl">
      <thead><tr><th>Website</th><th>CPU %</th><th>Memory</th><th>Processes</th><th>Running</th></tr></thead>
      <tbody>{(d.sites || []).map(s => <tr key={s.domain}><td><b>{s.domain}</b> <span className="muted small">{s.user}</span></td><td>{s.cpu}</td><td>{fmtBytes(s.memory)}</td><td>{s.processes}</td><td className="muted small">{s.commands.join(', ') || 'idle'}</td></tr>)}</tbody>
    </table></section>
    <h3 className="sub">Services</h3>
    <section className="card flush"><table className="tbl">
      <thead><tr><th>User</th><th>CPU %</th><th>Memory</th><th>Processes</th></tr></thead>
      <tbody>{(d.services || []).map(s => <tr key={s.user}><td>{s.user}</td><td>{s.cpu}</td><td>{fmtBytes(s.memory)}</td><td>{s.processes}</td></tr>)}</tbody>
    </table></section>
    <p className="muted small">PHP sites only use CPU/memory while serving requests (PHP-FPM on demand). Refreshes every 5 seconds.</p>
  </>;
}
