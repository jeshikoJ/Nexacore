import React, { useEffect, useState } from 'react';
import { api, fmtBytes } from '../api.js';
import { useUI } from '../ui.jsx';
import { useDomains, DomainPicker } from './common.jsx';

export default function DiskUsage() {
  const { toast } = useUI();
  const [domain, setDomain, domains] = useDomains();
  const [p, setP] = useState('');
  const [data, setData] = useState(null);
  const [overview, setOverview] = useState(null);
  useEffect(() => { api('/stats').then(s => setOverview(s)).catch(() => {}); }, []);
  useEffect(() => {
    if (!domain) return;
    setData(null);
    api(`/files/${domain}/du?path=${encodeURIComponent(p)}`).then(setData).catch(e => toast(e.message, 'bad'));
  }, [domain, p]);
  if (!domains) return <div className="center"><span className="spinner" /></div>;
  const crumbs = p ? p.split('/') : [];
  const max = data ? Math.max(1, ...data.items.map(i => i.size), data.files) : 1;

  return (
    <>
      {overview && <section className="card">
        <h2>Server disk</h2>
        <div className="kv">
          <span>Total used</span><b>{fmtBytes(overview.usage.disk.used)} of {fmtBytes(overview.usage.disk.total)}</b>
          <span>MySQL databases</span><b>{fmtBytes(overview.usage.dbDisk)}</b>
          <span>Email</span><b>{fmtBytes(overview.usage.mailDisk)}</b>
          {overview.usage.mongoDisk > 0 && <><span>MongoDB</span><b>{fmtBytes(overview.usage.mongoDisk)}</b></>}
          <span>Backups</span><b>{fmtBytes(overview.usage.backups)}</b>
          {Object.entries(overview.perDomain).map(([d, b]) => <React.Fragment key={d}><span>{d}</span><b>{fmtBytes(b)}</b></React.Fragment>)}
        </div>
      </section>}
      {domains.length > 0 && <>
        <div className="toolbar">
          <div className="actions"><DomainPicker domains={domains} value={domain} onChange={d => { setDomain(d); setP(''); }} />
            <span className="crumbs"><a onClick={() => setP('')}>/var/www/{domain}</a>{crumbs.map((c, i) => <React.Fragment key={i}> / <a onClick={() => setP(crumbs.slice(0, i + 1).join('/'))}>{c}</a></React.Fragment>)}</span>
          </div>
          {data && <b>{fmtBytes(data.total)}</b>}
        </div>
        <section className="card flush"><table className="tbl">
          <thead><tr><th>Folder</th><th style={{ width: '45%' }}></th><th>Size</th></tr></thead>
          <tbody>
            {!data && <tr><td colSpan="3" className="empty"><span className="spinner" /></td></tr>}
            {data?.items.map(i => <tr key={i.path}><td><a onClick={() => setP(i.path)} style={{ cursor: 'pointer' }}>📁 {i.name}</a></td>
              <td><div className="bar"><div className="bar-fill ok" style={{ width: (i.size / max) * 100 + '%' }} /></div></td><td>{fmtBytes(i.size)}</td></tr>)}
            {data && data.files > 0 && <tr><td className="muted">Files in this folder</td><td><div className="bar"><div className="bar-fill warn" style={{ width: (data.files / max) * 100 + '%' }} /></div></td><td>{fmtBytes(data.files)}</td></tr>}
          </tbody></table></section>
      </>}
    </>
  );
}
