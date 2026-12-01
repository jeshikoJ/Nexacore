// cPanel-style home: tool categories on the left, general information + statistics on the right.
import React, { useEffect, useState } from 'react';
import { api, fmtBytes, openExternal } from '../api.js';
import { Bar } from '../ui.jsx';
import { CATALOG } from '../App.jsx';

export default function Tools({ me }) {
  const [s, setS] = useState(null);
  const [collapsed, setCollapsed] = useState(() => { try { return JSON.parse(localStorage.getItem('hp-tools-collapsed') || '{}'); } catch { return {}; } });
  useEffect(() => { api('/stats').then(setS).catch(() => {}); }, []);
  const toggle = g => { const n = { ...collapsed, [g]: !collapsed[g] }; setCollapsed(n); try { localStorage.setItem('hp-tools-collapsed', JSON.stringify(n)); } catch {} };

  return (
    <div className="tools-layout">
      <div className="tools-main">
        {CATALOG.map(cat => (
          <section key={cat.group} className="card tool-group">
            <button className="tool-head" onClick={() => toggle(cat.group)}><span>{cat.group}</span><span className="muted">{collapsed[cat.group] ? '▾' : '▴'}</span></button>
            {!collapsed[cat.group] && <div className="tool-grid">
              {cat.items.map(([label, to, icon]) => (
                <a key={label + to} className="tool" href={to.startsWith('/') ? to : '#' + to} target={to.startsWith('/') ? '_blank' : undefined} rel="noreferrer"
                  onClick={to === '/phpmyadmin/' ? e => { e.preventDefault(); openExternal(to); } : undefined}>
                  <span className="tool-ic">{icon}</span><span>{label}</span>
                </a>
              ))}
            </div>}
          </section>
        ))}
      </div>
      <aside className="tools-side">
        <section className="card">
          <h2>General Information</h2>
          <div className="kv">
            <span>Current User</span><b>{me.user}</b>
            <span>Shared IP Address</span><b>{me.serverIp}</b>
            <span>Home Directory</span><b>/var/www</b>
            {s && <><span>Server</span><b>{s.server.hostname}</b><span>OS</span><b>{s.server.os}</b></>}
          </div>
          <a href="#dashboard" className="small">Server Information →</a>
        </section>
        <section className="card">
          <h2>Statistics</h2>
          {!s ? <span className="spinner" /> : <>
            <Bar label="File Usage" used={s.usage.inodes.used} total={s.usage.inodes.total} fmt={n => (n || 0).toLocaleString()} />
            <Bar label="Disk Usage" used={s.usage.disk.used} total={s.usage.disk.total} fmt={fmtBytes} />
            <Bar label="Physical Memory Usage" used={s.usage.memory.used} total={s.usage.memory.total} fmt={fmtBytes} />
            <Bar label="CPU Usage" used={s.load.cpu * s.server.cores} total={100 * s.server.cores} right={`${(s.load.cpu * s.server.cores).toFixed(0)} / ${100 * s.server.cores} (${s.load.cpu}%)`} />
            <Bar label="Database Disk Usage" used={s.usage.dbDisk} total={s.usage.disk.total} fmt={fmtBytes} />
            <Bar label="Number of Processes" used={s.usage.processes.used} total={0} right={String(s.usage.processes.used)} />
            <div className="kv stat-list">
              <span>Domains</span><b>{s.counts.domains} / ∞</b>
              <span>Subdomains</span><b>{s.counts.subdomains} / ∞</b>
              <span>Email Accounts</span><b>{s.counts.emails} / ∞</b>
              <span>Forwarders</span><b>{s.counts.forwarders} / ∞</b>
              <span>MySQL® Databases</span><b>{s.counts.databases} / ∞</b>
              <span>DNS Zones</span><b>{s.counts.zones} / ∞</b>
              <span>Applications</span><b>{s.counts.nodeApps} / ∞</b>
              <span>Bandwidth (since boot)</span><b>{fmtBytes(s.usage.bandwidth.rx + s.usage.bandwidth.tx)} / ∞</b>
            </div>
          </>}
        </section>
      </aside>
    </div>
  );
}
