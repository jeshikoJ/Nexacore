import React, { useEffect, useState } from 'react';
import { api, fmtBytes } from '../api.js';
import { Modal, Confirm, useUI, Copy, Bar } from '../ui.jsx';

export default function Email({ tab: routeTab }) {
  const { toast, runJob } = useUI();
  const [data, setData] = useState(null);
  const [tab, setTab] = useState(['forwarders', 'domains'].includes(routeTab) ? routeTab : 'accounts');
  const [modal, setModal] = useState(null);
  const [host, setHost] = useState('');
  const [check, setCheck] = useState(null);
  const load = () => api('/email').then(d => { setData(d); setHost(h => h || d.mailHost); }).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); api('/email/check').then(setCheck).catch(() => {}); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;
  if (!data.installed) return <section className="card empty">Mail server is not installed. Re-run <code>bash install.sh</code> on the server to add it.</section>;

  const setHostname = async () => { try { const r = await api('/email/hostname', { method: 'POST', body: { host } }); await runJob(r.job, `Mail hostname ${host}`); load(); } catch (e) { toast(e.message, 'bad'); } };
  const enableDomain = async d => { try { const r = await api('/email/domains', { method: 'POST', body: { domain: d } }); setModal({ type: 'records', domain: d, records: r.records }); load(); } catch (e) { toast(e.message, 'bad'); } };
  const showRecords = async d => { try { const r = await api(`/email/domains/${d}/records`); setModal({ type: 'records', domain: d, records: r.records }); } catch (e) { toast(e.message, 'bad'); } };
  const mailDomains = data.domains.map(d => d.domain);
  const notEnabled = data.hostedDomains.filter(d => !mailDomains.includes(d));

  return (
    <>
      <div className="grid-2">
        <section className="card">
          <h2>Mail server</h2>
          <ul className="svc">{Object.entries(data.services).map(([k, v]) => <li key={k}><span className={'dot ' + (v === 'active' ? 'ok' : 'bad')} />{k}<span className="muted">{v}</span></li>)}</ul>
          {check && <ul className="svc">
            <li><span className={'dot ' + (check.port25 ? 'ok' : 'bad')} />Outbound port 25<span className="muted">{check.port25 ? 'open' : 'blocked — ask your VPS provider to unblock'}</span></li>
            <li><span className={'dot ' + (check.ptrOk ? 'ok' : 'warn')} />Reverse DNS (PTR)<span className="muted">{check.ptr.join(', ') || 'not set'}</span></li>
          </ul>}
        </section>
        <section className="card">
          <h2>Mail hostname &amp; webmail</h2>
          <label>Hostname (A record → {data.serverIp})<div className="inline">
            <input value={host} onChange={e => setHost(e.target.value)} placeholder="mail.yourdomain.com" />
            <button className="btn primary" onClick={setHostname}>{data.mailHostSecured ? 'Re-issue' : 'Secure'}</button></div></label>
          {data.mailHostSecured ? <div className="secret">
            <div>Webmail: <a href={`https://${data.mailHost}`} target="_blank" rel="noreferrer">https://{data.mailHost}</a></div>
            <div>IMAP <code>{data.mailHost}:993</code> SSL · POP3 <code>:995</code> · SMTP <code>:465</code> SSL or <code>:587</code> STARTTLS</div>
            <div className="muted small">Username = full email address</div>
          </div> : <p className="muted small">Set this once. It gets a Let's Encrypt certificate used by IMAP/SMTP, and serves Roundcube webmail. Then ask your provider to set PTR of {data.serverIp} to it.</p>}
        </section>
      </div>

      <div className="tabs" style={{ marginBottom: 14 }}>
        {[['accounts', `Mailboxes (${data.accounts.length})`], ['forwarders', `Forwarders (${data.forwarders.length})`], ['domains', `Mail domains (${data.domains.length})`]].map(([k, l]) =>
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'domains' && <>
        <section className="card flush"><table className="tbl">
          <thead><tr><th>Domain</th><th>DNS</th><th></th></tr></thead>
          <tbody>
            {data.domains.length === 0 && <tr><td colSpan="3" className="empty">Enable mail on a domain below.</td></tr>}
            {data.domains.map(d => <tr key={d.domain}><td><b>{d.domain}</b></td>
              <td>{d.hasZone ? <span className="pill ok">records added to your zone</span> : <span className="pill warn">add records at registrar</span>}</td>
              <td className="actions"><button className="btn sm ghost" onClick={() => showRecords(d.domain)}>DNS records</button>
                <button className="btn sm danger-ghost" onClick={() => setModal({ type: 'disable', domain: d.domain })}>Disable</button></td></tr>)}
          </tbody></table></section>
        {notEnabled.length > 0 && <><h3 className="sub">Enable mail for</h3>
          <div className="chips">{notEnabled.map(d => <span key={d} className="chip">{d}<button className="btn sm" onClick={() => enableDomain(d)}>Enable</button></span>)}</div></>}
      </>}

      {tab === 'accounts' && <>
        <div className="toolbar"><p className="muted">Mailboxes with IMAP/POP3/SMTP and webmail.</p>
          <button className="btn primary" disabled={!mailDomains.length} title={mailDomains.length ? '' : 'Enable a mail domain first'} onClick={() => setModal({ type: 'account' })}>+ Create email</button></div>
        <section className="card flush"><table className="tbl">
          <thead><tr><th>Email</th><th style={{ width: '30%' }}>Usage</th><th></th></tr></thead>
          <tbody>
            {data.accounts.length === 0 && <tr><td colSpan="3" className="empty">No mailboxes yet.</td></tr>}
            {data.accounts.map(acc => <tr key={acc.email}><td><b>{acc.email}</b></td>
              <td><Bar label="" used={acc.used} total={acc.quota * 1048576} fmt={fmtBytes} /></td>
              <td className="actions">
                {data.mailHostSecured && <a className="btn sm ghost" href={`https://${data.mailHost}`} target="_blank" rel="noreferrer">Webmail</a>}
                <button className="btn sm ghost" onClick={() => setModal({ type: 'password', email: acc.email })}>Password</button>
                <button className="btn sm ghost" onClick={() => setModal({ type: 'quota', email: acc.email, quota: acc.quota })}>Quota</button>
                <button className="btn sm danger-ghost" onClick={() => setModal({ type: 'delete', email: acc.email })}>Delete</button>
              </td></tr>)}
          </tbody></table></section>
      </>}

      {tab === 'forwarders' && <>
        <div className="toolbar"><p className="muted">Forward an address to one or more other inboxes (e.g. Gmail).</p>
          <button className="btn primary" disabled={!mailDomains.length} onClick={() => setModal({ type: 'forwarder' })}>+ Add forwarder</button></div>
        <section className="card flush"><table className="tbl">
          <thead><tr><th>Address</th><th>Forwards to</th><th></th></tr></thead>
          <tbody>
            {data.forwarders.length === 0 && <tr><td colSpan="3" className="empty">No forwarders.</td></tr>}
            {data.forwarders.map(f => <tr key={f.source}><td><b>{f.source}</b>{f.keepCopy && <span className="pill">keeps copy</span>}</td><td>{f.to.join(', ')}</td>
              <td className="actions"><button className="btn sm danger-ghost" onClick={async () => { try { await api(`/email/forwarders/${encodeURIComponent(f.source)}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); } }}>Delete</button></td></tr>)}
          </tbody></table></section>
      </>}

      {modal?.type === 'account' && <AccountModal domains={mailDomains} onClose={() => setModal(null)} onDone={r => { setModal({ type: 'created', ...r }); load(); }} />}
      {modal?.type === 'created' && <Modal title="Email account created" onClose={() => setModal(null)}>
        <div className="secret"><div>Email: <code>{modal.email}</code></div><div>Password: <code>{modal.password}</code> <Copy text={modal.password} /></div>
          <div>Server: <code>{modal.settings.host}</code></div><div>IMAP {modal.settings.imap} · POP3 {modal.settings.pop3}</div><div>SMTP {modal.settings.smtp}</div></div>
        <p className="muted small">Save the password now — it isn't shown again.</p></Modal>}
      {modal?.type === 'password' && <PasswordModal email={modal.email} onClose={() => setModal(null)} />}
      {modal?.type === 'quota' && <QuotaModal {...modal} onClose={() => setModal(null)} onDone={load} />}
      {modal?.type === 'forwarder' && <ForwarderModal domains={mailDomains} onClose={() => setModal(null)} onDone={load} />}
      {modal?.type === 'delete' && <Confirm title={`Delete ${modal.email}?`} danger confirmLabel="Delete" message="The mailbox and all its messages are deleted." onClose={() => setModal(null)}
        onConfirm={async () => { try { await api(`/email/accounts/${encodeURIComponent(modal.email)}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
      {modal?.type === 'disable' && <Confirm title={`Disable mail for ${modal.domain}?`} danger confirmLabel="Disable" message="The DKIM key is removed. Mailboxes must be deleted first." onClose={() => setModal(null)}
        onConfirm={async () => { try { await api(`/email/domains/${modal.domain}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
      {modal?.type === 'records' && <Modal title={`Mail DNS records — ${modal.domain}`} onClose={() => setModal(null)} wide>
        <p className="muted small">If this domain's nameservers are yours, these are already in its zone. Otherwise add them at GoDaddy / Hostinger.</p>
        <table className="tbl"><thead><tr><th>Type</th><th>Name</th><th>Value</th><th></th></tr></thead>
          <tbody>{modal.records.map((r, i) => <tr key={i}><td>{r.type}</td><td><code>{r.name}</code></td><td className="wrap-cell"><code className="small">{r.prio ? `${r.prio} ` : ''}{r.value}</code></td><td><Copy text={r.value} /></td></tr>)}</tbody></table>
      </Modal>}
    </>
  );
}

function AccountModal({ domains, onClose, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState({ user: '', domain: domains[0], password: '', quota: 1024 });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const go = async e => { e.preventDefault(); try { onDone(await api('/email/accounts', { method: 'POST', body: f })); } catch (e) { toast(e.message, 'bad'); } };
  return <Modal title="Create email account" onClose={onClose}><form onSubmit={go}>
    <label>Email<div className="inline"><input value={f.user} onChange={set('user')} placeholder="info" required autoFocus /><span className="muted suffix">@</span>
      <select value={f.domain} onChange={set('domain')}>{domains.map(d => <option key={d}>{d}</option>)}</select></div></label>
    <label>Password<input value={f.password} onChange={set('password')} placeholder="leave blank to generate" /></label>
    <label>Quota (MB)<input type="number" min="50" value={f.quota} onChange={set('quota')} /></label>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Create</button></div>
  </form></Modal>;
}

function PasswordModal({ email, onClose }) {
  const { toast } = useUI();
  const [pass, setPass] = useState(''); const [res, setRes] = useState(null);
  const go = async e => { e.preventDefault(); try { setRes(await api(`/email/accounts/${encodeURIComponent(email)}/password`, { method: 'POST', body: { password: pass || undefined } })); } catch (e) { toast(e.message, 'bad'); } };
  return <Modal title={`Password — ${email}`} onClose={onClose}>{res
    ? <div className="secret"><div>New password: <code>{res.password}</code> <Copy text={res.password} /></div></div>
    : <form onSubmit={go}><label>New password<input value={pass} onChange={e => setPass(e.target.value)} placeholder="leave blank to generate" /></label><div className="row-end"><button className="btn primary">Change</button></div></form>}</Modal>;
}

function QuotaModal({ email, quota, onClose, onDone }) {
  const { toast } = useUI();
  const [q, setQ] = useState(quota);
  const go = async e => { e.preventDefault(); try { await api(`/email/accounts/${encodeURIComponent(email)}/quota`, { method: 'POST', body: { quota: q } }); onClose(); onDone(); } catch (e) { toast(e.message, 'bad'); } };
  return <Modal title={`Quota — ${email}`} onClose={onClose}><form onSubmit={go}><label>Quota (MB)<input type="number" min="50" value={q} onChange={e => setQ(e.target.value)} /></label><div className="row-end"><button className="btn primary">Save</button></div></form></Modal>;
}

function ForwarderModal({ domains, onClose, onDone }) {
  const { toast } = useUI();
  const [f, setF] = useState({ user: '', domain: domains[0], to: '', keepCopy: false });
  const go = async e => { e.preventDefault(); try { await api('/email/forwarders', { method: 'POST', body: f }); onClose(); onDone(); } catch (e) { toast(e.message, 'bad'); } };
  return <Modal title="Add forwarder" onClose={onClose}><form onSubmit={go}>
    <label>Address<div className="inline"><input value={f.user} onChange={e => setF({ ...f, user: e.target.value })} placeholder="sales" required autoFocus /><span className="muted suffix">@</span>
      <select value={f.domain} onChange={e => setF({ ...f, domain: e.target.value })}>{domains.map(d => <option key={d}>{d}</option>)}</select></div></label>
    <label>Forward to (comma separated)<input value={f.to} onChange={e => setF({ ...f, to: e.target.value })} placeholder="you@gmail.com, team@example.com" required /></label>
    <label className="check"><input type="checkbox" checked={f.keepCopy} onChange={e => setF({ ...f, keepCopy: e.target.checked })} /> Keep a copy in the mailbox (if one exists)</label>
    <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Add</button></div>
  </form></Modal>;
}
