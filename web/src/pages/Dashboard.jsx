import React, { useEffect, useState } from 'react';
import { api, fmtBytes, fmtUptime } from '../api.js';
import { Bar, Spark } from '../ui.jsx';

export default function Dashboard() {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    const load = () => api('/stats').then(d => alive && (setS(d), setErr(''))).catch(e => alive && setErr(e.message));
    load(); const t = setInterval(load, 10000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (err && !s) return <div className="err">{err}</div>;
  if (!s) return <div className="center"><span className="spinner" /></div>;

  const h = s.history;
  const last = h[h.length - 1] || {};
  const u = s.usage;
  return (
    <>
      <div className="stat-row">
        <Stat label="Domains" value={s.counts.domains} href="#domains" />
        <Stat label="WordPress sites" value={s.counts.wordpress} href="#wordpress" />
        <Stat label="Databases" value={s.counts.databases} href="#databases" />
        <Stat label="SSL secured" value={`${s.counts.ssl}/${s.counts.domains}`} href="#ssl" />
        <Stat label="Email accounts" value={s.counts.emails} href="#email" />
        <Stat label="Forwarders" value={s.counts.forwarders} href="#email" />
        <Stat label="DNS zones" value={s.counts.zones} href="#dns" />
        <Stat label="Node.js apps" value={s.counts.nodeApps} href="#node" />
      </div>

      <div className="grid-2">
        <section className="card">
          <h2>Live performance <span className="muted small">last hour · 10s samples</span></h2>
          <Spark label="CPU" value={`${s.load.cpu}%`} data={h.map(x => x.cpu)} />
          <Spark label="Memory" value={`${last.mem ?? 0}%`} data={h.map(x => x.mem)} />
          <Spark label="Network in" value={`${fmtBytes(last.rx)}/s`} data={h.map(x => x.rx)} max={Math.max(1, ...h.map(x => x.rx))} />
          <Spark label="Network out" value={`${fmtBytes(last.tx)}/s`} data={h.map(x => x.tx)} max={Math.max(1, ...h.map(x => x.tx))} />
        </section>

        <section className="card">
          <h2>Statistics</h2>
          <Bar label="Disk Usage" used={u.disk.used} total={u.disk.total} fmt={fmtBytes} />
          <Bar label="Physical Memory Usage" used={u.memory.used} total={u.memory.total} fmt={fmtBytes} />
          {u.swap.total > 0 && <Bar label="Swap" used={u.swap.used} total={u.swap.total} fmt={fmtBytes} />}
          <Bar label="File Usage" used={u.inodes.used} total={u.inodes.total} fmt={n => (n || 0).toLocaleString()} />
          <Bar label="CPU Usage" used={s.load.cpu * s.server.cores} total={100 * s.server.cores} right={`${(s.load.cpu * s.server.cores).toFixed(0)} / ${100 * s.server.cores} (${s.load.cpu}%)`} />
          <Bar label="Database Disk Usage" used={u.dbDisk} total={u.disk.total} fmt={fmtBytes} />
          {u.mongoDisk > 0 && <Bar label="MongoDB Disk Usage" used={u.mongoDisk} total={u.disk.total} fmt={fmtBytes} />}
          <Bar label="Email Disk Usage" used={u.mailDisk} total={u.disk.total} fmt={fmtBytes} />
          <Bar label="Backups" used={u.backups} total={u.disk.total} fmt={fmtBytes} />
          <div className="kv">
            <span>Subdomains</span><b>{s.counts.subdomains}</b>
            <span>Number of Processes</span><b>{u.processes.used} ({u.processes.running} running)</b>
            <span>Load average</span><b>{s.load.avg}</b>
            <span>Bandwidth since boot</span><b>↓ {fmtBytes(u.bandwidth.rx)} · ↑ {fmtBytes(u.bandwidth.tx)}</b>
          </div>
        </section>
      </div>

      <div className="grid-3">
        <section className="card">
          <h2>Server</h2>
          <div className="kv">
            <span>Hostname</span><b>{s.server.hostname}</b>
            <span>IP</span><b>{s.server.ip}</b>
            <span>OS</span><b>{s.server.os}</b>
            <span>Kernel</span><b>{s.server.kernel}</b>
            <span>CPU</span><b>{s.server.cores} cores</b>
            <span>Uptime</span><b>{fmtUptime(s.server.uptime)}</b>
          </div>
        </section>
        <section className="card">
          <h2>Services</h2>
          <ul className="svc">{Object.entries(s.services).map(([k, v]) => <li key={k}><span className={'dot ' + (v === 'active' ? 'ok' : 'bad')} />{k}<span className="muted">{v}</span></li>)}</ul>
        </section>
        <section className="card">
          <h2>Disk by domain</h2>
          {Object.keys(s.perDomain).length === 0 ? <p className="muted">No domains yet.</p> :
            <ul className="svc">{Object.entries(s.perDomain).sort((a, b) => b[1] - a[1]).map(([d, b]) => <li key={d}>{d}<span className="muted">{fmtBytes(b)}</span></li>)}</ul>}
        </section>
      </div>

      <section className="card">
        <h2>Top processes</h2>
        <table className="tbl"><thead><tr><th>PID</th><th>Name</th><th>User</th><th>CPU %</th><th>Mem %</th></tr></thead>
          <tbody>{s.top.map(p => <tr key={p.pid}><td>{p.pid}</td><td>{p.name}</td><td>{p.user}</td><td>{p.cpu}</td><td>{p.mem}</td></tr>)}</tbody></table>
      </section>
    </>
  );
}

const Stat = ({ label, value, href }) => <a className="stat card" href={href}><span className="muted">{label}</span><strong>{value}</strong></a>;
