import React, { useEffect, useState } from 'react';
import { api, fmtBytes } from '../api.js';
import { Modal, Confirm, useUI, Copy } from '../ui.jsx';
import { openScanner } from './Malware.jsx';

export default function WordPress() {
  const { toast, runJob } = useUI();
  const [sites, setSites] = useState(null);
  const [install, setInstall] = useState(null);
  const [backups, setBackups] = useState(null);
  const [uninstall, setUninstall] = useState(null);
  const [pwd, setPwd] = useState(null);
  const [importDb, setImportDb] = useState(null);
  const load = () => api('/wordpress').then(d => setSites(d.sites)).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!sites) return <div className="center"><span className="spinner" /></div>;

  const job = async (path, body, title) => {
    try { const r = await api(path, { method: 'POST', body }); await runJob(r.job, title); load(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  const installed = sites.filter(s => s.wordpress);
  const available = sites.filter(s => !s.wordpress);

  return (
    <>
      <div className="toolbar">
        <p className="muted">{installed.length} installation{installed.length === 1 ? '' : 's'}. Install, back up, restore, update or remove WordPress per domain.</p>
        <button className="btn primary" disabled={!available.length} onClick={() => setInstall(available[0]?.domain)}>+ Install WordPress</button>
      </div>
      {sites.length === 0 && <section className="card empty">Add a domain first on the <a href="#domains">Domains</a> page.</section>}

      <div className="wp-list">
        {installed.map(s => {
          const url = (s.ssl ? 'https://' : 'http://') + s.domain;
          return (
            <section key={s.domain} className="card wp-row">
              <div className="wp-main">
                <a href={url} target="_blank" rel="noreferrer" className="wp-url">{url}</a>
                <div className="muted small">WordPress {s.wordpress.version || '?'} · PHP {s.php} · DB <code>{s.wordpress.db}</code> · admin <code>{s.wordpress.adminUser}</code> · {s.backups} backup{s.backups === 1 ? '' : 's'}</div>
              </div>
              <div className="actions wrap">
                <button className="btn sm primary" onClick={async () => {
                  const w = window.open('about:blank', '_blank');          // open now so popup blockers allow it
                  try { const r = await api('/wordpress/sso', { method: 'POST', body: { domain: s.domain } }); if (w) w.location.href = r.url; else location.href = r.url; }
                  catch (e) { if (w) w.close(); toast(e.message, 'bad'); }
                }}>Login</button>
                <button className="btn sm" onClick={() => job('/wordpress/backup', { domain: s.domain }, `Backup ${s.domain}`)}>Backup now</button>
                <button className="btn sm" onClick={() => setBackups(s.domain)}>Backups / Restore</button>
                <button className="btn sm" onClick={() => setImportDb(s)}>Import database</button>
                <button className="btn sm" onClick={() => openScanner(s.domain)}>🦠 Scan</button>
                <button className="btn sm" onClick={() => job('/wordpress/update', { domain: s.domain }, `Update ${s.domain}`)}>Update all</button>
                <button className="btn sm ghost" onClick={() => setPwd(s)}>Reset password</button>
                <button className="btn sm danger-ghost" onClick={() => setUninstall(s.domain)}>Uninstall</button>
              </div>
            </section>
          );
        })}
      </div>

      {available.length > 0 && installed.length > 0 && <h3 className="sub">Domains without WordPress</h3>}
      <div className="chips">
        {available.map(s => (
          <span key={s.domain} className="chip">{s.domain}
            <button className="btn sm" onClick={() => setInstall(s.domain)}>Install</button>
            {s.backups > 0 && <button className="btn sm ghost" onClick={() => setBackups(s.domain)}>Restore</button>}
          </span>
        ))}
      </div>

      {install && <InstallModal sites={available} initial={install} onClose={() => setInstall(null)} onDone={load} />}
      {backups && <BackupsModal domain={backups} onClose={() => { setBackups(null); load(); }} />}
      {uninstall && <UninstallModal domain={uninstall} onClose={() => setUninstall(null)} onDone={load} />}
      {pwd && <PasswordModal site={pwd} onClose={() => setPwd(null)} />}
      {importDb && <ImportDbModal site={importDb} onClose={() => setImportDb(null)} />}
    </>
  );
}

function InstallModal({ sites, initial, onClose, onDone }) {
  const { toast, runJob } = useUI();
  const [f, setF] = useState({ domain: initial, title: '', adminUser: 'admin', adminPass: '', adminEmail: '', locale: 'en_US', force: false });
  const [busy, setBusy] = useState(false);
  const set = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const submit = async e => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api('/wordpress/install', { method: 'POST', body: f });
      onClose(); await runJob(r.job, `Install WordPress on ${f.domain}`); onDone();
    } catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };
  return (
    <Modal title="Install WordPress" onClose={onClose}>
      <form onSubmit={submit}>
        <label>Domain<select value={f.domain} onChange={set('domain')}>{sites.map(s => <option key={s.domain}>{s.domain}</option>)}</select></label>
        <label>Site title<input value={f.title} onChange={set('title')} placeholder={f.domain} /></label>
        <div className="grid-2 tight">
          <label>Admin username<input value={f.adminUser} onChange={set('adminUser')} required /></label>
          <label>Admin password<input value={f.adminPass} onChange={set('adminPass')} placeholder="leave blank to generate" type="text" /></label>
        </div>
        <label>Admin email<input type="email" value={f.adminEmail} onChange={set('adminEmail')} required /></label>
        <label>Language<select value={f.locale} onChange={set('locale')}>
          {['en_US', 'en_GB', 'ta_IN', 'hi_IN', 'es_ES', 'fr_FR', 'de_DE', 'ar'].map(l => <option key={l}>{l}</option>)}
        </select></label>
        <label className="check"><input type="checkbox" checked={f.force} onChange={set('force')} /> Overwrite existing files in public_html</label>
        <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>Install</button></div>
      </form>
    </Modal>
  );
}

export function BackupsModal({ domain, onClose }) {
  const { toast, runJob } = useUI();
  const [list, setList] = useState(null);
  const [restore, setRestore] = useState(null);
  const load = () => api(`/wordpress/backups/${domain}`).then(d => setList(d.backups)).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  const remove = async f => { try { await api(`/wordpress/backups/${domain}/${f}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); } };
  return (
    <Modal title={`Backups — ${domain}`} onClose={onClose} wide>
      {!list ? <span className="spinner" /> : list.length === 0 ? <p className="muted">No backups yet.</p> : (
        <table className="tbl"><thead><tr><th>File</th><th>Size</th><th>Created</th><th></th></tr></thead>
          <tbody>{list.map(b => (
            <tr key={b.file}><td><code className="small">{b.file}</code></td><td>{fmtBytes(b.size)}</td><td>{new Date(b.created).toLocaleString()}</td>
              <td className="actions">
                <a className="btn sm ghost" href={`/api/wordpress/backups/${domain}/${b.file}`}>Download</a>
                <button className="btn sm" onClick={() => setRestore(b.file)}>Restore</button>
                <button className="btn sm danger-ghost" onClick={() => remove(b.file)}>Delete</button>
              </td></tr>
          ))}</tbody></table>
      )}
      {restore && <Confirm title="Restore backup?" danger confirmLabel="Restore" onClose={() => setRestore(null)}
        message={`All current files and the database of ${domain} will be replaced with ${restore}.`}
        onConfirm={async () => { try { const r = await api('/wordpress/restore', { method: 'POST', body: { domain, file: restore } }); await runJob(r.job, `Restore ${domain}`); } catch (e) { toast(e.message, 'bad'); } }} />}
    </Modal>
  );
}

function UninstallModal({ domain, onClose, onDone }) {
  const { toast, runJob } = useUI();
  const [backup, setBackup] = useState(true);
  return (
    <Confirm title={`Uninstall WordPress from ${domain}?`} danger confirmLabel="Uninstall" onClose={onClose}
      message="All WordPress files and its database will be deleted. The domain stays."
      onConfirm={async () => { try { const r = await api('/wordpress/uninstall', { method: 'POST', body: { domain, backup } }); await runJob(r.job, `Uninstall ${domain}`); onDone(); } catch (e) { toast(e.message, 'bad'); } }}>
      <label className="check"><input type="checkbox" checked={backup} onChange={e => setBackup(e.target.checked)} /> Take a backup first (recommended)</label>
    </Confirm>
  );
}

function PasswordModal({ site, onClose }) {
  const { toast } = useUI();
  const [user, setUser] = useState(site.wordpress.adminUser); const [pass, setPass] = useState(''); const [res, setRes] = useState(null);
  const go = async e => { e.preventDefault(); try { setRes(await api('/wordpress/password', { method: 'POST', body: { domain: site.domain, user, password: pass || undefined } })); } catch (e) { toast(e.message, 'bad'); } };
  return (
    <Modal title={`Reset WordPress password — ${site.domain}`} onClose={onClose}>
      {res ? <div className="secret"><div>User: <code>{res.user}</code></div><div>Password: <code>{res.password}</code> <Copy text={res.password} /></div></div> : (
        <form onSubmit={go}>
          <label>WordPress username<input value={user} onChange={e => setUser(e.target.value)} required /></label>
          <label>New password<input value={pass} onChange={e => setPass(e.target.value)} placeholder="leave blank to generate" /></label>
          <div className="row-end"><button className="btn primary">Reset</button></div>
        </form>
      )}
    </Modal>
  );
}

// Upload a .sql (or .sql.gz / .sql.zip) and import it into this site's database.
// Plain .sql is gzipped in the browser first (5–10× less to upload), then sent in parallel chunks.
const CHUNK = 4 * 1024 * 1024, PARALLEL = 6;
function ImportDbModal({ site, onClose }) {
  const { toast, runJob } = useUI();
  const [file, setFile] = useState(null);
  const [replace, setReplace] = useState(true);
  const [stage, setStage] = useState(null);          // {label, pct}
  const busy = !!stage;

  const go = async () => {
    try {
      let blob = file, name = file.name;
      if (/\.sql$/i.test(name) && 'CompressionStream' in window) {
        let read = 0;
        const count = new TransformStream({ transform(c, ctl) { read += c.length; setStage({ label: 'Compressing', pct: Math.round(read / file.size * 100) }); ctl.enqueue(c); } });
        blob = await new Response(file.stream().pipeThrough(count).pipeThrough(new CompressionStream('gzip'))).blob();
        name += '.gz';
      }
      const id = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
      const n = Math.max(1, Math.ceil(blob.size / CHUNK));
      let next = 0, done = 0;
      setStage({ label: `Uploading ${fmtBytes(blob.size)}`, pct: 0 });
      const worker = async () => {
        while (next < n) {
          const i = next++;
          for (let attempt = 1; ; attempt++) {
            try {
              const r = await fetch(`/api/files/${site.domain}/sql-chunk?id=${id}&i=${i}`, { method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/octet-stream' }, body: blob.slice(i * CHUNK, (i + 1) * CHUNK) });
              if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
              break;
            } catch (e) { if (attempt >= 4) throw e; await new Promise(r => setTimeout(r, 1500 * attempt)); }
          }
          done++; setStage({ label: `Uploading ${fmtBytes(blob.size)}`, pct: Math.round(done / n * 100) });
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL, n) }, worker));
      setStage({ label: 'Starting import', pct: 100 });
      const r = await api(`/files/${site.domain}/sql-finish`, { method: 'POST', body: { id, chunks: n, name, db: site.wordpress.db, replace } });
      onClose();
      await runJob(r.job, `Import database → ${site.domain}`);
    } catch (e) { toast(e.message, 'bad'); setStage(null); }
  };

  return <Modal title={`Import database · ${site.domain}`} onClose={busy ? undefined : onClose}>
    <p className="muted small">Upload the site's <code>.sql</code> (or <code>.sql.gz</code> / <code>.sql.zip</code>) export. It is imported into <code>{site.wordpress.db}</code> and the WordPress table prefix is set automatically. No size limit.</p>
    <input type="file" accept=".sql,.gz,.zip" disabled={busy} onChange={e => setFile(e.target.files[0] || null)} />
    {file && <p className="small">{file.name} · {fmtBytes(file.size)}{/\.sql$/i.test(file.name) ? ' — will be compressed before upload' : ''}</p>}
    <label className="check"><input type="checkbox" checked={replace} disabled={busy} onChange={e => setReplace(e.target.checked)} /> Replace the current database content (recommended for a migration)</label>
    {stage && <div style={{ margin: '12px 0' }}>
      <div className="small">{stage.label} — {stage.pct}%</div>
      <div style={{ height: 8, background: 'var(--line, #ddd)', borderRadius: 4, overflow: 'hidden' }}><div style={{ width: stage.pct + '%', height: '100%', background: 'var(--ink, #000)', transition: 'width .3s' }} /></div>
      <div className="muted small">Keep this tab open until the import starts.</div>
    </div>}
    <div className="row-end"><button className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button><button className="btn primary" disabled={!file || busy} onClick={go}>{busy ? 'Working…' : 'Upload & import'}</button></div>
  </Modal>;
}
