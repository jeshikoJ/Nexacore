import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, Confirm, useUI, Copy } from '../ui.jsx';

export default function Ssh() {
  const { toast } = useUI();
  const [data, setData] = useState(null);
  const [key, setKey] = useState('');
  const [gen, setGen] = useState(null);
  const [del, setDel] = useState(null);
  const [pw, setPw] = useState(null);
  const load = () => api('/ssh').then(setData).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;

  const download = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; a.click(); };

  return (
    <>
      <div className="grid-2">
        <section className="card">
          <h2>Connect</h2>
          <pre className="log">ssh root@{data.host}</pre>
          <p className="muted small">With a key file: <code>ssh -i hostpanel_key root@{data.host}</code></p>
          <div className="kv"><span>Password login</span><b className={data.passwordAuth ? 'bad-t' : 'ok-t'}>{data.passwordAuth === null ? 'unknown' : data.passwordAuth ? 'Enabled' : 'Disabled (keys only)'}</b></div>
          {data.passwordAuth
            ? <button className="btn" disabled={!data.keys.length} title={data.keys.length ? '' : 'Add a key first'} onClick={() => setPw(false)}>Disable password login (keys only)</button>
            : <button className="btn ghost" onClick={() => setPw(true)}>Re-enable password login</button>}
        </section>
        <section className="card">
          <h2>Manage SSH keys</h2>
          <button className="btn primary" onClick={async () => { try { setGen(await api('/ssh/generate', { method: 'POST', body: { comment: 'hostpanel' } })); load(); } catch (e) { toast(e.message, 'bad'); } }}>Generate a new key</button>
          <label style={{ marginTop: 14 }}>Or import a public key<textarea rows={3} value={key} onChange={e => setKey(e.target.value)} placeholder="ssh-ed25519 AAAA… you@laptop" /></label>
          <div className="row-end"><button className="btn" onClick={async () => { try { await api('/ssh/keys', { method: 'POST', body: { key } }); setKey(''); toast('Key authorized'); load(); } catch (e) { toast(e.message, 'bad'); } }}>Import key</button></div>
        </section>
      </div>
      <section className="card flush"><table className="tbl">
        <thead><tr><th>Type</th><th>Comment</th><th>Fingerprint</th><th></th></tr></thead>
        <tbody>
          {data.keys.length === 0 && <tr><td colSpan="4" className="empty">No authorized keys.</td></tr>}
          {data.keys.map(k => <tr key={k.fingerprint}><td>{k.type}</td><td>{k.comment || <span className="muted">—</span>}</td><td><code className="small">{k.fingerprint}</code></td>
            <td className="actions"><button className="btn sm danger-ghost" onClick={() => setDel(k)}>Revoke</button></td></tr>)}
        </tbody></table></section>

      {gen && <Modal title="New SSH key" onClose={() => setGen(null)} wide>
        <p className="note">Download the private key now — it is not stored on the server and can't be shown again.</p>
        <div className="actions wrap" style={{ justifyContent: 'flex-start', marginBottom: 10 }}>
          <button className="btn primary" onClick={() => download('hostpanel_key', gen.privateKey)}>Download private key</button>
          <Copy text={gen.privateKey} />
        </div>
        <pre className="log">{gen.privateKey}</pre>
        <p className="muted small">Windows: save it to <code>C:\Users\you\.ssh\hostpanel_key</code>, then <code>ssh -i $HOME\.ssh\hostpanel_key root@{data.host}</code>. PuTTY users: convert it with PuTTYgen (Load → Save private key).</p>
      </Modal>}
      {del && <Confirm title="Revoke key?" danger confirmLabel="Revoke" message={`${del.type} ${del.comment} (${del.fingerprint})`} onClose={() => setDel(null)}
        onConfirm={async () => { try { await api(`/ssh/keys/${encodeURIComponent(del.fingerprint)}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
      {pw !== null && <Confirm title={pw ? 'Enable password login?' : 'Disable password login?'} danger={!pw} confirmLabel={pw ? 'Enable' : 'Disable'} onClose={() => setPw(null)}
        message={pw ? 'Root can log in with a password again.' : 'Only the SSH keys listed below will work. First test a key login in a NEW terminal window — if it fails you could lock yourself out (the VPS provider console still works).'}
        onConfirm={async () => { try { await api('/ssh/password-auth', { method: 'POST', body: { enabled: pw } }); toast('SSH updated'); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
    </>
  );
}
