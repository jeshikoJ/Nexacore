import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, Confirm, useUI } from '../ui.jsx';

export default function NodeApps({ tab }) {
  const { toast, runJob } = useUI();
  const [data, setData] = useState(null);
  const [modal, setModal] = useState(null);
  const [opened, setOpened] = useState(false);
  const [ver, setVer] = useState('22');
  const load = () => api('/node').then(setData).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;
  if (!opened && tab) { setOpened(true); const fr = data.sites.filter(x => x.type === 'php'); if (fr.length) setTimeout(() => setModal(tab === 'static' ? { type: 'static' } : { type: 'app', runtime: tab }), 0); }

  const act = async (d, action) => { try { await api(`/node/apps/${d}/${action}`, { method: 'POST' }); toast(`${d}: ${action}`); load(); } catch (e) { toast(e.message, 'bad'); } };
  const job = async (path, body, title) => { try { const r = await api(path, { method: 'POST', body }); await runJob(r.job, title); load(); } catch (e) { toast(e.message, 'bad'); } };
  const nodeSites = data.sites.filter(s => s.type === 'node');
  const staticSites = data.sites.filter(s => s.type === 'static');
  const free = data.sites.filter(s => s.type === 'php');

  return (
    <>
      <div className="grid-2">
        <section className="card">
          <h2>Node.js versions</h2>
          <div className="chips">
            <span className="chip">system {data.systemNode}</span>
            {data.versions.map(v => <span key={v} className="chip">v{v}<button className="btn sm danger-ghost" onClick={async () => { try { await api(`/node/versions/${v}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); } }}>×</button></span>)}
          </div>
          <div className="inline" style={{ marginTop: 12 }}>
            <input value={ver} onChange={e => setVer(e.target.value)} placeholder="22, 20.18.1, lts" style={{ maxWidth: 180 }} />
            <button className="btn" onClick={() => job('/node/versions', { version: ver }, `Install Node.js ${ver}`)}>Install version</button>
          </div>
        </section>
        <section className="card">
          <h2>Host an app</h2>
          <p className="muted small">Pick a domain or subdomain (e.g. <code>api.yourdomain.com</code>). Node apps run as a service and are proxied by Nginx. React/Vue builds are served as static files with SPA routing.</p>
          <div className="actions wrap">
            <button className="btn primary" disabled={!free.length} onClick={() => setModal({ type: 'app', runtime: 'node' })}>+ Node.js app</button>
            <button className="btn" disabled={!free.length} onClick={() => setModal({ type: 'app', runtime: 'python' })}>+ Python app</button>
            <button className="btn" disabled={!free.length} onClick={() => setModal({ type: 'app', runtime: 'ruby' })}>+ Ruby app</button>
            <button className="btn" disabled={!free.length} onClick={() => setModal({ type: 'static' })}>+ React / static site</button>
          </div>
        </section>
      </div>

      <h3 className="sub">Applications (Node.js, Python, Ruby)</h3>
      {nodeSites.length === 0 && <section className="card empty">No applications yet.</section>}
      {nodeSites.map(s => (
        <section key={s.domain} className="card wp-row">
          <div className="wp-main">
            <a className="wp-url" href={(s.ssl ? 'https://' : 'http://') + s.domain} target="_blank" rel="noreferrer">{s.domain}</a>
            <span className={'pill ' + (s.status === 'active' ? 'ok' : 'bad')}>{s.status}</span>
            <div className="muted small">{s.node.runtime === 'python' ? '🐍 Python' : s.node.runtime === 'ruby' ? '💎 Ruby' : `Node ${s.node.version}`} · port {s.node.port} · <code>/var/www/{s.domain}/{s.node.dir}</code> · {s.node.command || (s.node.mode === 'npm' ? `npm run ${s.node.script}` : `node ${s.node.startup}`)}</div>
          </div>
          <div className="actions wrap">
            <button className="btn sm" onClick={() => act(s.domain, 'restart')}>Restart</button>
            {s.status === 'active' ? <button className="btn sm ghost" onClick={() => act(s.domain, 'stop')}>Stop</button> : <button className="btn sm ghost" onClick={() => act(s.domain, 'start')}>Start</button>}
            {(s.node.runtime || 'node') === 'node' ? <>
              <button className="btn sm ghost" onClick={() => job(`/node/apps/${s.domain}/npm`, { command: 'install' }, `npm install — ${s.domain}`)}>npm install</button>
              <button className="btn sm ghost" onClick={() => setModal({ type: 'script', site: s })}>Run script</button>
            </> : <button className="btn sm ghost" onClick={() => job(`/node/apps/${s.domain}/deps`, {}, `Install dependencies — ${s.domain}`)}>{s.node.runtime === 'python' ? 'pip install' : 'bundle install'}</button>}
            <button className="btn sm ghost" onClick={() => setModal({ type: 'git', site: s })}>Git deploy</button>
            <button className="btn sm ghost" onClick={() => setModal({ type: 'env', site: s })}>Env vars</button>
            <button className="btn sm ghost" onClick={() => setModal({ type: 'app', site: s })}>Settings</button>
            <button className="btn sm ghost" onClick={() => setModal({ type: 'logs', site: s })}>Logs</button>
            <a className="btn sm ghost" href="#files">Files</a>
            <button className="btn sm danger-ghost" onClick={() => setModal({ type: 'reset', site: s })}>Remove app</button>
          </div>
        </section>
      ))}

      <h3 className="sub">React / static sites</h3>
      {staticSites.length === 0 && <section className="card empty">No static sites yet.</section>}
      {staticSites.map(s => (
        <section key={s.domain} className="card wp-row">
          <div className="wp-main">
            <a className="wp-url" href={(s.ssl ? 'https://' : 'http://') + s.domain} target="_blank" rel="noreferrer">{s.domain}</a>
            <div className="muted small">Serving <code>/var/www/{s.domain}/{s.staticDir}</code> with SPA fallback</div>
          </div>
          <div className="actions wrap">
            <button className="btn sm" onClick={() => setModal({ type: 'git', site: s, build: true })}>Git deploy + build</button>
            <button className="btn sm ghost" onClick={() => setModal({ type: 'script', site: s, dir: s.staticDir.split('/').slice(0, -1).join('/') || 'app' })}>npm run build</button>
            <button className="btn sm ghost" onClick={() => setModal({ type: 'static', site: s })}>Change folder</button>
            <button className="btn sm danger-ghost" onClick={() => setModal({ type: 'reset', site: s })}>Back to PHP</button>
          </div>
        </section>
      ))}

      {modal?.type === 'app' && <AppModal sites={modal.site ? [modal.site] : free} site={modal.site} runtime={modal.runtime} versions={data.versions} onClose={() => setModal(null)} onDone={load} />}
      {modal?.type === 'static' && <StaticModal sites={modal.site ? [modal.site] : free} site={modal.site} onClose={() => setModal(null)} onDone={load} />}
      {modal?.type === 'env' && <EnvModal site={modal.site} onClose={() => setModal(null)} onDone={load} />}
      {modal?.type === 'logs' && <LogsModal site={modal.site} onClose={() => setModal(null)} />}
      {modal?.type === 'script' && <ScriptModal site={modal.site} dir={modal.dir} onClose={() => setModal(null)} onRun={b => { setModal(null); job(`/node/apps/${modal.site.domain}/npm`, b, `npm run ${b.script} — ${modal.site.domain}`); }} />}
      {modal?.type === 'git' && <GitModal site={modal.site} build={modal.build} onClose={() => setModal(null)} onRun={b => { setModal(null); job('/node/git', b, `Git deploy — ${modal.site.domain}`); }} />}
      {modal?.type === 'reset' && <Confirm title={`Switch ${modal.site.domain} back to PHP hosting?`} danger confirmLabel="Switch" message="The service is stopped and removed. Files are kept." onClose={() => setModal(null)}
        onConfirm={async () => { try { await api('/node/reset', { method: 'POST', body: { domain: modal.site.domain } }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
    </>
  );
}

function AppModal({ sites, site, runtime: rt0, versions, onClose, onDone }) {
  const { toast } = useUI();
  const n = site?.node || {};
  const [f, setF] = useState({ domain: site?.domain || sites[0]?.domain, dir: n.dir || 'app', mode: n.mode || 'file', startup: n.startup || 'server.js', script: n.script || 'start', version: n.version || versions[0] || 'system', memoryMax: n.memoryMax || 1024,
    runtime: n.runtime || (['python', 'ruby'].includes(rt0) ? rt0 : 'node'), command: n.command || '' });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const [busy, setBusy] = useState(false);
  const go = async e => { e.preventDefault(); setBusy(true); try { const r = await api('/node/apps', { method: 'POST', body: f }); toast(`App running on port ${r.port}`); onClose(); onDone(); } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); } };
  return <Modal title={site ? `App settings — ${site.domain}` : 'New Node.js app'} onClose={onClose}><form onSubmit={go}>
    {!site && <label>Domain<select value={f.domain} onChange={set('domain')}>{sites.map(s => <option key={s.domain}>{s.domain}</option>)}</select></label>}
    <div className="grid-2 tight">
      <label>App folder<input value={f.dir} onChange={set('dir')} /></label>
      {f.runtime === 'node' && <label>Node version<select value={f.version} onChange={set('version')}><option value="system">system</option>{versions.map(v => <option key={v} value={v}>{v}</option>)}</select></label>}
    </div>
    <label>Runtime<select value={f.runtime} onChange={set('runtime')} disabled={!!site}><option value="node">Node.js</option><option value="python">Python</option><option value="ruby">Ruby</option></select></label>
    {f.runtime === 'node' ? <>
      <label>Start with<select value={f.mode} onChange={set('mode')}><option value="file">node &lt;file&gt;</option><option value="npm">npm run &lt;script&gt;</option></select></label>
      {f.mode === 'file' ? <label>Startup file<input value={f.startup} onChange={set('startup')} /></label> : <label>npm script<input value={f.script} onChange={set('script')} /></label>}
    </> : <>
      <label>Start command<input value={f.command} onChange={set('command')} placeholder={f.runtime === 'python' ? 'python3 app.py' : 'ruby app.rb'} /></label>
      <p className="muted small">{f.runtime === 'python'
        ? <>Flask/Django: add gunicorn to requirements.txt and use <code>{'gunicorn app:app --bind 127.0.0.1:${PORT}'}</code> (Django: <code>{'gunicorn mysite.wsgi --bind 127.0.0.1:${PORT}'}</code>). A virtualenv is used automatically.</>
        : <>Rails/Sinatra: <code>{'bundle exec puma -b tcp://127.0.0.1:${PORT}'}</code>. Gems install into vendor/bundle.</>}</p>
    </>}
    <label>Memory limit (MB)<input type="number" value={f.memoryMax} onChange={set('memoryMax')} /></label>
    <p className="muted small">Your app must listen on <code>process.env.PORT</code> (127.0.0.1). A sample server is created if the folder is empty.</p>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{site ? 'Save & restart' : 'Create app'}</button></div>
  </form></Modal>;
}

function StaticModal({ sites, site, onClose, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState({ domain: site?.domain || sites[0]?.domain, dir: site?.staticDir || 'app/dist' });
  const go = async e => { e.preventDefault(); try { const r = await api('/node/static', { method: 'POST', body: f }); if (r.warning) toast(r.warning, 'bad'); else toast('Static site live'); onClose(); onDone(); } catch (e) { toast(e.message, 'bad'); } };
  return <Modal title="React / static site" onClose={onClose}><form onSubmit={go}>
    {!site && <label>Domain<select value={f.domain} onChange={e => setF({ ...f, domain: e.target.value })}>{sites.map(s => <option key={s.domain}>{s.domain}</option>)}</select></label>}
    <label>Build folder (inside /var/www/{f.domain})<input value={f.dir} onChange={e => setF({ ...f, dir: e.target.value })} /></label>
    <p className="muted small">Vite → <code>app/dist</code>, Create React App → <code>app/build</code>. Deploy the source with Git, then run <b>npm run build</b>, or upload the built files with the File Manager.</p>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
  </form></Modal>;
}

function EnvModal({ site, onClose, onDone }) {
  const { toast } = useUI();
  const [rows, setRows] = useState(() => Object.entries(site.node.env || {}).map(([k, v]) => ({ k, v })).concat([{ k: '', v: '' }]));
  const setRow = (i, key, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [key]: val } : r)));
  const go = async () => {
    const env = Object.fromEntries(rows.filter(r => r.k.trim()).map(r => [r.k.trim().toUpperCase(), r.v]));
    try { await api(`/node/apps/${site.domain}/env`, { method: 'POST', body: { env } }); toast('Saved — app restarted'); onClose(); onDone(); } catch (e) { toast(e.message, 'bad'); }
  };
  return <Modal title={`Environment — ${site.domain}`} onClose={onClose} wide>
    <p className="muted small"><code>PORT={site.node.port}</code> and <code>NODE_ENV=production</code> are set automatically.</p>
    {rows.map((r, i) => <div className="inline" key={i} style={{ marginBottom: 6 }}>
      <input value={r.k} onChange={e => setRow(i, 'k', e.target.value)} placeholder="KEY" style={{ maxWidth: 220 }} />
      <input value={r.v} onChange={e => setRow(i, 'v', e.target.value)} placeholder="value" />
      <button className="btn sm ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button></div>)}
    <button className="btn sm" onClick={() => setRows([...rows, { k: '', v: '' }])}>+ Variable</button>
    <div className="row-end"><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go}>Save &amp; restart</button></div>
  </Modal>;
}

function LogsModal({ site, onClose }) {
  const [lines, setLines] = useState('Loading…');
  const load = () => api(`/node/apps/${site.domain}/logs`).then(d => setLines(d.lines || 'No output yet.')).catch(e => setLines(e.message));
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);
  return <Modal title={`Logs — ${site.domain}`} onClose={onClose} wide><pre className="log">{lines}</pre></Modal>;
}

function ScriptModal({ site, dir, onClose, onRun }) {
  const [f, setF] = useState({ script: 'build', dir: dir || site.node?.dir || 'app', restart: true });
  return <Modal title={`Run npm script — ${site.domain}`} onClose={onClose}><form onSubmit={e => { e.preventDefault(); onRun({ command: 'run', ...f }); }}>
    <div className="grid-2 tight">
      <label>Script<input value={f.script} onChange={e => setF({ ...f, script: e.target.value })} /></label>
      <label>Folder<input value={f.dir} onChange={e => setF({ ...f, dir: e.target.value })} /></label>
    </div>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Run</button></div>
  </form></Modal>;
}

function GitModal({ site, build, onClose, onRun }) {
  const dir0 = site.type === 'static' ? (site.staticDir.split('/').slice(0, -1).join('/') || 'app') : site.node?.dir || 'app';
  const [f, setF] = useState({ domain: site.domain, repo: '', branch: 'main', dir: dir0, npmInstall: true, build: !!build });
  const set = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return <Modal title={`Git deploy — ${site.domain}`} onClose={onClose}><form onSubmit={e => { e.preventDefault(); onRun(f); }}>
    <label>Repository URL (first deploy only)<input value={f.repo} onChange={set('repo')} placeholder="https://github.com/you/app.git" /></label>
    <p className="muted small">Private repo: use an https URL with a token, e.g. <code>https://&lt;token&gt;@github.com/you/app.git</code>. Later deploys just run <code>git pull</code>.</p>
    <div className="grid-2 tight">
      <label>Branch<input value={f.branch} onChange={set('branch')} /></label>
      <label>Folder<input value={f.dir} onChange={set('dir')} /></label>
    </div>
    <label className="check"><input type="checkbox" checked={f.npmInstall} onChange={set('npmInstall')} /> npm install</label>
    <label className="check"><input type="checkbox" checked={f.build} onChange={set('build')} /> npm run build</label>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Deploy</button></div>
  </form></Modal>;
}
