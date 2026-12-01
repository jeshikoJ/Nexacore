import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, Confirm, useUI } from '../ui.jsx';

export default function Php() {
  const { toast, runJob } = useUI();
  const [data, setData] = useState(null);
  const [edit, setEdit] = useState(null);
  const [mods, setMods] = useState(null);
  const [rm, setRm] = useState(null);
  const [inst, setInst] = useState('');
  const load = () => api('/php').then(d => { setData(d); setInst(d.available[d.available.length - 1] || ''); }).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;

  const install = async () => { try { const r = await api('/php/install', { method: 'POST', body: { version: inst } }); await runJob(r.job, `Install PHP ${inst}`); load(); } catch (e) { toast(e.message, 'bad'); } };
  const restart = async v => { try { await api(`/php/${v}/restart`, { method: 'POST' }); toast(`PHP ${v} restarted`); load(); } catch (e) { toast(e.message, 'bad'); } };

  return (
    <>
      <div className="toolbar">
        <p className="muted">Change a domain's PHP version on the Domains page. Here you install versions and edit their php.ini limits.</p>
        {data.available.length > 0 && <div className="actions">
          <select value={inst} onChange={e => setInst(e.target.value)}>{data.available.map(v => <option key={v}>{v}</option>)}</select>
          <button className="btn primary" onClick={install}>Install PHP {inst}</button>
        </div>}
      </div>
      <div className="grid-3">
        {data.versions.map(v => (
          <section key={v.version} className="card">
            <div className="php-head"><h2>PHP {v.version}{v.version === data.default && <span className="pill">default</span>}</h2><span className={'dot ' + (v.status === 'active' ? 'ok' : 'bad')} title={v.status} /></div>
            <div className="kv">
              {data.iniKeys.slice(0, 5).map(k => <React.Fragment key={k}><span>{k}</span><b>{v.ini[k] || 'default'}</b></React.Fragment>)}
              <span>Domains</span><b>{v.domains.length ? v.domains.join(', ') : '—'}</b>
            </div>
            <div className="actions wrap">
              <button className="btn sm" onClick={() => setEdit(v)}>Edit php.ini</button>
              <button className="btn sm ghost" onClick={() => setMods(v)}>Extensions ({v.modules.length})</button>
              <button className="btn sm ghost" onClick={() => restart(v.version)}>Restart</button>
              {v.version !== data.default && <button className="btn sm danger-ghost" onClick={() => setRm(v.version)}>Remove</button>}
            </div>
          </section>
        ))}
      </div>
      {edit && <IniModal v={edit} keys={data.iniKeys} onClose={() => setEdit(null)} onDone={load} />}
      {mods && <Modal title={`PHP ${mods.version} extensions`} onClose={() => setMods(null)}><div className="chips">{mods.modules.map(m => <span key={m} className="chip">{m}</span>)}</div></Modal>}
      {rm && <Confirm title={`Remove PHP ${rm}?`} danger confirmLabel="Remove" message="All packages for this version will be purged." onClose={() => setRm(null)}
        onConfirm={async () => { try { const r = await api('/php/uninstall', { method: 'POST', body: { version: rm } }); await runJob(r.job, `Remove PHP ${rm}`); load(); } catch (e) { toast(e.message, 'bad'); } }} />}
    </>
  );
}

function IniModal({ v, keys, onClose, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState(() => Object.fromEntries(keys.map(k => [k, v.ini[k] || ''])));
  const save = async e => {
    e.preventDefault();
    try { await api(`/php/${v.version}/ini`, { method: 'POST', body: f }); toast(`PHP ${v.version} updated`); onClose(); onDone(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  return (
    <Modal title={`php.ini — PHP ${v.version}`} onClose={onClose}>
      <form onSubmit={save}>
        {keys.map(k => <label key={k}>{k}<input value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} placeholder="default" /></label>)}
        <p className="muted small">Examples: 512M, 300, Off. Applies to every domain on this version.</p>
        <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Save &amp; reload</button></div>
      </form>
    </Modal>
  );
}
