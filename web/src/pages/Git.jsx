import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, useUI } from '../ui.jsx';

export default function Git() {
  const { toast, runJob } = useUI();
  const [data, setData] = useState(null);
  const [create, setCreate] = useState(false);
  const [log, setLog] = useState(null);
  const load = () => api('/git').then(setData).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;
  const job = async (path, body, title) => { try { const r = await api(path, { method: 'POST', body }); await runJob(r.job, title); load(); } catch (e) { toast(e.message, 'bad'); } };
  const showLog = async r => { setLog({ repo: r }); try { setLog({ repo: r, ...(await api(`/git/log?domain=${r.domain}&path=${encodeURIComponent(r.path)}`)) }); } catch (e) { toast(e.message, 'bad'); setLog(null); } };

  return (
    <>
      <div className="toolbar">
        <p className="muted">Repositories found inside your websites. Clone a repository, pull updates or switch branches. Private repos: use <code>https://&lt;token&gt;@github.com/you/repo.git</code>.</p>
        <button className="btn primary" disabled={!data.domains.length} onClick={() => setCreate(true)}>+ Clone repository</button>
      </div>
      {data.repos.length === 0 && <section className="card empty">No repositories yet.</section>}
      {data.repos.map(r => (
        <section key={r.dir} className="card wp-row">
          <div className="wp-main">
            <b>{r.domain}/{r.path}</b> <span className="pill">{r.branch || '?'}</span>{r.dirty > 0 && <span className="pill warn">{r.dirty} changed</span>}
            <div className="muted small">{r.remote || 'no remote'}{r.last && <> · {r.last.hash} {r.last.subject} — {r.last.author}, {new Date(r.last.date).toLocaleString()}</>}</div>
            {r.error && <div className="err small">{r.error}</div>}
          </div>
          <div className="actions wrap">
            <button className="btn sm primary" onClick={() => job('/git/pull', { domain: r.domain, path: r.path }, `git pull — ${r.domain}/${r.path}`)}>Pull / Deploy</button>
            <button className="btn sm ghost" onClick={() => showLog(r)}>History &amp; branches</button>
            <a className="btn sm ghost" href="#files" onClick={() => { try { sessionStorage.setItem('hp-fm-domain', r.domain); } catch {} }}>Files</a>
          </div>
        </section>
      ))}
      {create && <CloneModal domains={data.domains} onClose={() => setCreate(false)} onRun={b => { setCreate(false); job('/git/clone', b, `git clone → ${b.domain}/${b.path}`); }} />}
      {log && <Modal title={`${log.repo.domain}/${log.repo.path}`} onClose={() => setLog(null)} wide>
        {!log.commits ? <span className="spinner" /> : <>
          <label>Switch branch<div className="inline">
            <select id="hp-branch" defaultValue={log.repo.branch}>{log.branches.map(b => <option key={b}>{b}</option>)}</select>
            <button className="btn" onClick={() => { const b = document.getElementById('hp-branch').value; setLog(null); job('/git/checkout', { domain: log.repo.domain, path: log.repo.path, branch: b }, `git checkout ${b}`); }}>Checkout</button></div></label>
          <table className="tbl"><tbody>{log.commits.map(c => <tr key={c.hash}><td><code>{c.hash}</code></td><td>{c.subject}</td><td className="muted small">{c.author}</td><td className="muted small">{new Date(c.date).toLocaleString()}</td></tr>)}</tbody></table>
        </>}
      </Modal>}
    </>
  );
}

function CloneModal({ domains, onClose, onRun }) {
  const [f, setF] = useState({ domain: domains[0], path: 'repos/myapp', repo: '', branch: '' });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return <Modal title="Clone repository" onClose={onClose}><form onSubmit={e => { e.preventDefault(); onRun(f); }}>
    <label>Clone URL<input value={f.repo} onChange={set('repo')} placeholder="https://github.com/you/app.git" required /></label>
    <label>Domain<select value={f.domain} onChange={set('domain')}>{domains.map(d => <option key={d}>{d}</option>)}</select></label>
    <label>Folder (inside /var/www/{f.domain}/)<input value={f.path} onChange={set('path')} /></label>
    <label>Branch (optional)<input value={f.branch} onChange={set('branch')} placeholder="default branch" /></label>
    <p className="muted small">To deploy directly as the website, clone into an empty <code>public_html</code> (delete the placeholder index.html first), or use Applications → Git deploy for Node/React apps.</p>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Clone</button></div>
  </form></Modal>;
}
