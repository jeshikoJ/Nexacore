import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, Confirm, useUI, Copy } from '../ui.jsx';
import { Tabs } from './common.jsx';

const TABS = [['ips', 'IP Blocker'], ['modsec', 'ModSecurity'], ['2fa', 'Two-Factor Authentication'], ['tokens', 'API Tokens']];

export default function Security({ tab = 'ips' }) {
  return <>
    <Tabs tabs={TABS} active={tab} base="security" />
    {tab === 'ips' && <IpBlocker />}
    {tab === 'modsec' && <ModSec />}
    {tab === '2fa' && <TwoFA />}
    {tab === 'tokens' && <Tokens />}
    <p className="muted small" style={{ marginTop: 20 }}>Also see: <a href="#site/hotlink">Hotlink protection</a> · <a href="#site/flood">Leech / flood protection</a> · <a href="#ssh">SSH Access</a> · <a href="#ssl">SSL/TLS</a></p>
  </>;
}

function IpBlocker() {
  const { toast } = useUI();
  const [d, setD] = useState(null);
  const [f, setF] = useState({ ip: '', note: '' });
  const load = () => api('/security/ips').then(setD).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!d) return <div className="center"><span className="spinner" /></div>;
  return <>
    <section className="card">
      <h2>Block an IP address or range</h2>
      <p className="muted small">Blocked addresses can't reach any website (403) or any other service (firewall). Your current IP is <code>{d.yourIp}</code>.</p>
      <div className="inline wrap">
        <input value={f.ip} onChange={e => setF({ ...f, ip: e.target.value })} placeholder="1.2.3.4 or 1.2.3.0/24" style={{ maxWidth: 260 }} />
        <input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="Note (optional)" />
        <button className="btn primary" onClick={async () => { try { await api('/security/ips', { method: 'POST', body: f }); setF({ ip: '', note: '' }); toast('Blocked'); load(); } catch (e) { toast(e.message, 'bad'); } }}>Block</button>
      </div>
    </section>
    <section className="card flush"><table className="tbl">
      <thead><tr><th>IP / range</th><th>Note</th><th>Blocked</th><th></th></tr></thead>
      <tbody>{d.blocked.length === 0 ? <tr><td colSpan="4" className="empty">No blocked addresses.</td></tr> : d.blocked.map(b =>
        <tr key={b.ip}><td><code>{b.ip}</code></td><td>{b.note}</td><td className="muted small">{new Date(b.created).toLocaleString()}</td>
          <td className="actions"><button className="btn sm ghost" onClick={async () => { try { await api(`/security/ips/${encodeURIComponent(b.ip)}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); } }}>Unblock</button></td></tr>)}</tbody>
    </table></section>
  </>;
}

function ModSec() {
  const { toast, runJob } = useUI();
  const [d, setD] = useState(null);
  const load = () => api('/security/modsec').then(setD).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!d) return <div className="center"><span className="spinner" /></div>;
  return <section className="card">
    <h2>ModSecurity web application firewall</h2>
    {!d.available ? <>
      <p>Blocks SQL injection, XSS, path traversal and other attacks using the OWASP Core Rule Set.</p>
      <button className="btn primary" onClick={async () => { try { const r = await api('/security/modsec/install', { method: 'POST' }); await runJob(r.job, 'Install ModSecurity'); load(); } catch (e) { toast(e.message, 'bad'); } }}>Install ModSecurity</button>
    </> : <>
      <label>Server-wide mode<div className="inline">
        {['On', 'DetectionOnly', 'Off'].map(m => <button key={m} className={'btn ' + (d.mode === m ? 'primary' : 'ghost')} onClick={async () => { try { await api('/security/modsec/mode', { method: 'POST', body: { mode: m } }); load(); } catch (e) { toast(e.message, 'bad'); } }}>{m === 'DetectionOnly' ? 'Detection only' : m}</button>)}
      </div></label>
      <p className="muted small"><b>Detection only</b> logs attacks without blocking — use it first for a few days, check the domain's error log, then switch to <b>On</b>.</p>
      <h3 className="sub">Domains</h3>
      <ul className="svc">{d.domains.map(x => <li key={x.domain}>
        <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={x.enabled} onChange={async e => { try { await api(`/web/${x.domain}/modsec`, { method: 'POST', body: { enabled: e.target.checked } }); load(); } catch (er) { toast(er.message, 'bad'); } }} /> {x.domain}</label>
      </li>)}</ul>
    </>}
  </section>;
}

function TwoFA() {
  const { toast } = useUI();
  const [d, setD] = useState(null);
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(null);
  const load = () => api('/security/2fa').then(setD).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!d) return <div className="center"><span className="spinner" /></div>;
  return <section className="card">
    <h2>Two-factor authentication {d.enabled ? <span className="pill ok">enabled</span> : <span className="pill warn">disabled</span>}</h2>
    {d.enabled ? <>
      <p>Logging in to the panel needs your password <b>and</b> a code from your authenticator app.</p>
      <label>Current code to disable<div className="inline"><input value={code} onChange={e => setCode(e.target.value)} placeholder="123456" style={{ maxWidth: 160 }} />
        <button className="btn danger-ghost" onClick={async () => { try { await api('/security/2fa/disable', { method: 'POST', body: { code } }); setCode(''); toast('2FA disabled'); load(); } catch (e) { toast(e.message, 'bad'); } }}>Disable 2FA</button></div></label>
    </> : !setup ? <>
      <p>Protect the panel with a code from Google Authenticator, Microsoft Authenticator, Authy or 1Password.</p>
      <button className="btn primary" onClick={async () => { try { setSetup(await api('/security/2fa/setup', { method: 'POST' })); } catch (e) { toast(e.message, 'bad'); } }}>Set up 2FA</button>
    </> : <div className="twofa">
      <img src={setup.qr} alt="QR code for the authenticator app" width="220" height="220" />
      <div>
        <ol className="steps">
          <li>Scan the QR code with your authenticator app.</li>
          <li>Or enter this key manually: <code>{setup.secret}</code> <Copy text={setup.secret} /></li>
          <li>Enter the 6-digit code it shows:</li>
        </ol>
        <div className="inline" style={{ marginTop: 8 }}><input value={code} onChange={e => setCode(e.target.value)} placeholder="123456" style={{ maxWidth: 160 }} autoFocus />
          <button className="btn primary" onClick={async () => { try { const r = await api('/security/2fa/enable', { method: 'POST', body: { code } }); setRecovery(r.recovery); setSetup(null); setCode(''); load(); } catch (e) { toast(e.message, 'bad'); } }}>Verify &amp; enable</button></div>
      </div>
    </div>}
    <p className="muted small">Lost your phone? On the server run: <code>node /opt/hostpanel/server/cli.js disable-2fa</code></p>
    {recovery && <Modal title="Recovery codes" onClose={() => setRecovery(null)}>
      <p>Each code works once if you lose your phone. Store them somewhere safe — they are not shown again.</p>
      <pre className="log">{recovery.join('\n')}</pre><Copy text={recovery.join('\n')} />
    </Modal>}
  </section>;
}

function Tokens() {
  const { toast } = useUI();
  const [d, setD] = useState(null);
  const [name, setName] = useState('');
  const [created, setCreated] = useState(null);
  const [del, setDel] = useState(null);
  const load = () => api('/security/tokens').then(setD).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!d) return <div className="center"><span className="spinner" /></div>;
  return <>
    <section className="card">
      <h2>Create API token</h2>
      <p className="muted small">Tokens give full access to the panel API (everything except 2FA and token management). Use them for scripts and automation.</p>
      <div className="inline"><input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. backup-script" />
        <button className="btn primary" onClick={async () => { try { setCreated(await api('/security/tokens', { method: 'POST', body: { name } })); setName(''); load(); } catch (e) { toast(e.message, 'bad'); } }}>Create</button></div>
    </section>
    <section className="card flush"><table className="tbl">
      <thead><tr><th>Name</th><th>Created</th><th>Last used</th><th></th></tr></thead>
      <tbody>{d.tokens.length === 0 ? <tr><td colSpan="4" className="empty">No tokens.</td></tr> : d.tokens.map(t =>
        <tr key={t.id}><td><b>{t.name}</b></td><td className="muted small">{new Date(t.created).toLocaleString()}</td><td className="muted small">{t.lastUsed ? new Date(t.lastUsed).toLocaleString() : 'never'}</td>
          <td className="actions"><button className="btn sm danger-ghost" onClick={() => setDel(t)}>Revoke</button></td></tr>)}</tbody>
    </table></section>
    {created && <Modal title="API token created" onClose={() => setCreated(null)} wide>
      <div className="secret"><div>Token: <code className="wrap-cell">{created.token}</code> <Copy text={created.token} /></div></div>
      <p className="muted small">Example:</p><pre className="log">{created.usage}</pre>
      <p className="muted small">Copy it now — it is not shown again.</p>
    </Modal>}
    {del && <Confirm title={`Revoke ${del.name}?`} danger confirmLabel="Revoke" message="Scripts using this token stop working immediately." onClose={() => setDel(null)}
      onConfirm={async () => { try { await api(`/security/tokens/${del.id}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
  </>;
}
