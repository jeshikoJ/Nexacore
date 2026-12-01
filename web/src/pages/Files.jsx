import React, { useEffect, useRef, useState } from 'react';
import { api, fmtBytes } from '../api.js';
import { Modal, Confirm, useUI } from '../ui.jsx';
import { openScanner } from './Malware.jsx';

const EDITABLE = /\.(php|html?|css|js|jsx|ts|tsx|json|txt|md|xml|ini|conf|env|htaccess|ya?ml|svg|sql|sh|py|log|csv)$|^\.(htaccess|env|user\.ini)$/i;
const ARCHIVE = /\.(zip|tar|tar\.gz|tgz)$/i;
const SQLFILE = /\.sql(\.gz|\.zip)?$/i;

export default function Files() {
  const { toast } = useUI();
  const [domains, setDomains] = useState([]);
  const [domain, setDomain] = useState(() => sessionStorage.getItem('hp-fm-domain') || '');
  const [cwd, setCwd] = useState('public_html');
  const [list, setList] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [clip, setClip] = useState(null);
  const fileRef = useRef(null);

  useEffect(() => { api('/domains').then(d => { setDomains(d.domains.map(x => x.domain)); if (!domain && d.domains[0]) setDomain(d.domains[0].domain); }).catch(e => toast(e.message, 'bad')); }, []);
  const load = (p = cwd) => {
    if (!domain) return;
    setList(null); setSel(new Set());
    api(`/files/${domain}/list?path=${encodeURIComponent(p)}`).then(d => { setList(d.items); setCwd(d.path); })
      .catch(e => { toast(e.message, 'bad'); if (p) load(''); });
  };
  useEffect(() => { if (domain) { try { sessionStorage.setItem('hp-fm-domain', domain); } catch {} load('public_html'); } }, [domain]);

  const P = name => (cwd ? cwd + '/' : '') + name;
  const post = async (op, body, msg) => {
    setBusy(true);
    try { await api(`/files/${domain}/${op}`, { method: 'POST', body: { path: cwd, ...body } }); if (msg) toast(msg); load(); }
    catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const upload = async files => {
    if (!files.length) return;
    const fd = new FormData(); fd.append('path', cwd); [...files].forEach(f => fd.append('files', f));
    setBusy(true);
    try {
      const r = await fetch(`/api/files/${domain}/upload`, { method: 'POST', body: fd, credentials: 'same-origin' });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Upload failed');
      toast(`Uploaded ${d.count} file(s)`); load();
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const toggle = n => { const s = new Set(sel); s.has(n) ? s.delete(n) : s.add(n); setSel(s); };
  const selected = [...sel];
  const crumbs = cwd ? cwd.split('/') : [];

  if (!domains.length) return <section className="card empty">Add a domain first.</section>;
  return (
    <>
      <div className="toolbar">
        <div className="actions">
          <select value={domain} onChange={e => setDomain(e.target.value)}>{domains.map(d => <option key={d}>{d}</option>)}</select>
          <span className="crumbs">
            <a onClick={() => load('')}>/var/www/{domain}</a>
            {crumbs.map((c, i) => <React.Fragment key={i}> / <a onClick={() => load(crumbs.slice(0, i + 1).join('/'))}>{c}</a></React.Fragment>)}
          </span>
        </div>
        <div className="actions wrap">
          {busy && <span className="spinner" />}
          <button className="btn sm" onClick={() => setModal({ type: 'new', kind: 'mkdir' })}>+ Folder</button>
          <button className="btn sm" onClick={() => setModal({ type: 'new', kind: 'touch' })}>+ File</button>
          <button className="btn sm primary" onClick={() => fileRef.current?.click()}>Upload</button>
          <input ref={fileRef} type="file" multiple hidden onChange={e => upload(e.target.files)} />
        </div>
      </div>

      <div className="toolbar sel-bar">
        <span className="muted small">{selected.length ? `${selected.length} selected` : 'Tip: drag files onto the list to upload'}</span>
        <div className="actions wrap">
          {clip && <button className="btn sm primary" onClick={async () => { await post(clip.op, { target: cwd, paths: clip.paths }, `${clip.op === 'move' ? 'Moved' : 'Copied'} here`); setClip(null); }}>Paste {clip.paths.length} ({clip.op})</button>}
          <button className="btn sm ghost" disabled={!selected.length} onClick={() => setClip({ op: 'copy', paths: selected.map(P) })}>Copy</button>
          <button className="btn sm ghost" disabled={!selected.length} onClick={() => setClip({ op: 'move', paths: selected.map(P) })}>Cut</button>
          <button className="btn sm ghost" disabled={!selected.length} onClick={() => setModal({ type: 'compress' })}>Compress</button>
          <button className="btn sm ghost" disabled={!selected.length} onClick={() => setModal({ type: 'chmod' })}>Permissions</button>
          <button className="btn sm danger-ghost" disabled={!selected.length} onClick={() => setModal({ type: 'delete' })}>Delete</button>
          <button className="btn sm ghost" onClick={() => post('fix-permissions', {}, 'Permissions reset')}>Fix permissions</button>
          <button className="btn sm ghost" onClick={() => openScanner(domain)}>🦠 Scan site</button>
        </div>
      </div>

      <section className="card flush" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); upload(e.dataTransfer.files); }}>
        <table className="tbl fm">
          <thead><tr><th style={{ width: 30 }}><input type="checkbox" checked={!!list?.length && sel.size === list.length} onChange={e => setSel(e.target.checked ? new Set(list.map(i => i.name)) : new Set())} /></th><th>Name</th><th>Size</th><th>Modified</th><th>Perms</th><th></th></tr></thead>
          <tbody>
            {cwd && <tr><td /><td colSpan="5"><a onClick={() => load(cwd.split('/').slice(0, -1).join('/'))}>⬑ ..</a></td></tr>}
            {!list && <tr><td colSpan="6" className="empty"><span className="spinner" /></td></tr>}
            {list?.length === 0 && <tr><td colSpan="6" className="empty">Empty folder</td></tr>}
            {list?.map(it => (
              <tr key={it.name} className={sel.has(it.name) ? 'sel' : ''}>
                <td><input type="checkbox" checked={sel.has(it.name)} onChange={() => toggle(it.name)} /></td>
                <td>{it.dir
                  ? <a onClick={() => load(P(it.name))}>📁 {it.name}</a>
                  : <span>{EDITABLE.test(it.name) ? <a onClick={() => setModal({ type: 'edit', path: P(it.name) })}>📄 {it.name}</a> : <>📄 {it.name}</>}</span>}
                  {it.link && <span className="pill">link</span>}</td>
                <td className="muted">{it.dir ? '—' : fmtBytes(it.size)}</td>
                <td className="muted small">{new Date(it.mtime).toLocaleString()}</td>
                <td><code className="small">{it.mode}</code></td>
                <td className="actions">
                  {!it.dir && <a className="btn sm ghost" href={`/api/files/${domain}/download?path=${encodeURIComponent(P(it.name))}`}>Download</a>}
                  {SQLFILE.test(it.name) && <button className="btn sm" onClick={() => setModal({ type: 'importsql', path: P(it.name), name: it.name })}>Import to DB</button>}
                  {ARCHIVE.test(it.name) && !SQLFILE.test(it.name) && <button className="btn sm ghost" onClick={() => post('extract', { path: P(it.name) }, 'Extracted')}>Extract</button>}
                  <button className="btn sm ghost" onClick={() => setModal({ type: 'rename', name: it.name })}>Rename</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {modal?.type === 'importsql' && <ImportSql domain={domain} path={modal.path} name={modal.name} onClose={() => setModal(null)} />}
      {modal?.type === 'edit' && <Editor domain={domain} path={modal.path} onClose={() => setModal(null)} onSaved={() => load()} />}
      {modal?.type === 'new' && <NameModal title={modal.kind === 'mkdir' ? 'New folder' : 'New file'} onClose={() => setModal(null)}
        onSubmit={async name => { await post(modal.kind, { name }); setModal(null); }} />}
      {modal?.type === 'rename' && <NameModal title={`Rename ${modal.name}`} initial={modal.name} onClose={() => setModal(null)}
        onSubmit={async name => { await post('rename', { path: P(modal.name), name }); setModal(null); }} />}
      {modal?.type === 'compress' && <NameModal title="Compress to zip" initial="archive.zip" onClose={() => setModal(null)}
        onSubmit={async name => { await post('compress', { name, items: selected }, 'Archive created'); setModal(null); }} />}
      {modal?.type === 'chmod' && <NameModal title="Permissions (octal)" initial="644" onClose={() => setModal(null)}
        onSubmit={async mode => { await post('chmod', { mode, paths: selected.map(P) }, 'Permissions changed'); setModal(null); }} />}
      {modal?.type === 'delete' && <Confirm title={`Delete ${selected.length} item(s)?`} danger confirmLabel="Delete" message={selected.join(', ')} onClose={() => setModal(null)}
        onConfirm={() => post('delete', { paths: selected.map(P) }, 'Deleted')} />}
    </>
  );
}

function NameModal({ title, initial = '', onSubmit, onClose }) {
  const [v, setV] = useState(initial);
  return <Modal title={title} onClose={onClose}><form onSubmit={e => { e.preventDefault(); onSubmit(v.trim()); }}>
    <input value={v} onChange={e => setV(e.target.value)} autoFocus required />
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">OK</button></div>
  </form></Modal>;
}

function Editor({ domain, path, onClose, onSaved }) {
  const { toast } = useUI();
  const [content, setContent] = useState(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { api(`/files/${domain}/read?path=${encodeURIComponent(path)}`).then(d => setContent(d.content)).catch(e => { toast(e.message, 'bad'); onClose(); }); }, []);
  const save = async () => {
    try { await api(`/files/${domain}/write`, { method: 'POST', body: { path, content } }); setDirty(false); toast('Saved'); onSaved(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  const key = e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); }
    if (e.key === 'Tab') { e.preventDefault(); const t = e.target, s = t.selectionStart; const v = content.slice(0, s) + '  ' + content.slice(t.selectionEnd); setContent(v); setDirty(true); requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = s + 2; }); }
  };
  return (
    <Modal title={`${path}${dirty ? ' •' : ''}`} onClose={() => { if (!dirty || confirmLeave()) onClose(); }} wide>
      {content === null ? <span className="spinner" /> :
        <textarea className="code-edit" value={content} spellCheck={false} onKeyDown={key} onChange={e => { setContent(e.target.value); setDirty(true); }} />}
      <div className="row-end"><span className="muted small">Ctrl+S to save</span><button className="btn ghost" onClick={onClose}>Close</button><button className="btn primary" disabled={!dirty} onClick={save}>Save</button></div>
    </Modal>
  );
}
function confirmLeave() { return window.confirm('Discard unsaved changes?'); }

function ImportSql({ domain, path, name, onClose }) {
  const { toast, runJob } = useUI();
  const [t, setT] = useState(null);
  const [db, setDb] = useState('');
  const [replace, setReplace] = useState(true);
  useEffect(() => { api(`/files/${domain}/targets`).then(d => { setT(d); setDb(d.suggested || d.mine[0] || ''); }).catch(e => { toast(e.message, 'bad'); onClose(); }); }, []);
  const go = async () => {
    try { const r = await api(`/files/${domain}/import-sql`, { method: 'POST', body: { path, db, replace } }); onClose(); await runJob(r.job, `Import ${name} → ${db}`); }
    catch (e) { toast(e.message, 'bad'); }
  };
  return <Modal title={`Import ${name}`} onClose={onClose}>
    {!t ? <div className="center"><span className="spinner" /></div> : <>
      <label>Into database
        <select value={db} onChange={e => setDb(e.target.value)}>
          <option value="">— choose —</option>
          {t.mine.length > 0 && <optgroup label={`${domain}`}>{t.mine.map(n => <option key={n} value={n}>{n}{n === t.suggested ? '  (WordPress)' : ''}</option>)}</optgroup>}
          <optgroup label="All databases">{t.all.filter(n => !t.mine.includes(n)).map(n => <option key={n}>{n}</option>)}</optgroup>
        </select></label>
      <label className="check"><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} /> Replace: empty the database first (recommended for a site migration)</label>
      <p className="muted small">Runs on the server — no upload or size limit. For WordPress, the table prefix in wp-config.php is set automatically.</p>
      <div className="row-end"><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!db} onClick={go}>Import</button></div>
    </>}
  </Modal>;
}
