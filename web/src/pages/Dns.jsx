import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, Confirm, useUI, Copy } from '../ui.jsx';

export default function Dns({ tab }) {
  const { toast } = useUI();
  const [data, setData] = useState(null);
  const [zone, setZone] = useState(null);
  const [base, setBase] = useState('');
  const [adding, setAdding] = useState(false);
  const [check, setCheck] = useState(null);
  const load = () => api('/dns').then(d => { setData(d); setBase(d.nsBase); }).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="center"><span className="spinner" /></div>;
  if (zone) return <ZoneEditor zone={zone} types={data.types} onBack={() => { setZone(null); load(); }} />;

  const saveNs = async () => {
    try { const r = await api('/dns/nameservers', { method: 'POST', body: { base } }); toast(`Nameservers: ${r.nameservers.join(', ')}`); load(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  const doCheck = async z => { setCheck({ zone: z }); try { setCheck({ zone: z, ...(await api(`/dns/check/${z}`)) }); } catch (e) { toast(e.message, 'bad'); setCheck(null); } };

  return (
    <>
      <div className="grid-2">
        <section className="card">
          <h2>Your nameservers <span className={'pill ' + (data.status === 'active' ? 'ok' : 'bad')}>BIND {data.status}</span></h2>
          <label>Nameserver domain<div className="inline">
            <input value={base} onChange={e => setBase(e.target.value)} placeholder="yourdomain.com" />
            <button className="btn primary" onClick={saveNs}>Save</button></div></label>
          {data.nameservers.length > 0 ? (
            <div className="secret">
              <div><b>ns1:</b> <code>{data.nameservers[0]}</code> → <code>{data.serverIp}</code> <Copy text={data.nameservers[0]} /></div>
              <div><b>ns2:</b> <code>{data.nameservers[1]}</code> → <code>{data.serverIp}</code> <Copy text={data.nameservers[1]} /></div>
            </div>
          ) : <p className="muted small">Pick a domain you own, e.g. bpoautoaccept.com → ns1/ns2.bpoautoaccept.com.</p>}
        </section>
        <section className="card">
          <h2>Registrar steps</h2>
          <ol className="steps">
            <li><b>Once, on the nameserver domain</b> — register child nameservers (glue):<br />
              GoDaddy: Domain → DNS → <i>Hostnames</i> → add <code>ns1</code> and <code>ns2</code> → {data.serverIp}<br />
              Hostinger: Domains → Manage → <i>Child nameservers</i> → ns1 / ns2 → {data.serverIp}</li>
            <li><b>Every domain</b> — Nameservers → <i>Custom</i> → {data.nameservers.join(' and ') || 'ns1 / ns2'}</li>
            <li>Wait 1–24 h, then use <b>Check</b> below.</li>
          </ol>
        </section>
      </div>

      <div className="toolbar">
        <p className="muted">Zones are created automatically when you add a domain. Subdomains are added to their parent zone.</p>
        <button className="btn" onClick={() => setAdding(true)}>+ Add zone</button>
      </div>
      <section className="card flush">
        <table className="tbl">
          <thead><tr><th>Zone</th><th>Records</th><th>Serial</th><th></th></tr></thead>
          <tbody>
            {data.zones.length === 0 && <tr><td colSpan="4" className="empty">No zones yet.</td></tr>}
            {data.zones.map(z => (
              <tr key={z.zone}>
                <td><b>{z.zone}</b>{z.zone === data.nsBase && <span className="pill">nameservers</span>}</td>
                <td>{z.records}</td><td className="muted">{z.serial}</td>
                <td className="actions">
                  <button className="btn sm ghost" onClick={() => doCheck(z.zone)}>Check</button>
                  <button className="btn sm primary" onClick={() => setZone(z.zone)}>Manage</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {adding && <AddZone onClose={() => setAdding(false)} onDone={load} />}
      {check && <Modal title={`Public DNS — ${check.zone}`} onClose={() => setCheck(null)}>
        {check.ns === undefined ? <span className="spinner" /> : <div className="kv">
          <span>Nameservers</span><b>{check.ns.join(', ') || '—'}</b>
          <span>Using your NS</span><b className={check.usingOurNs ? 'ok-t' : 'bad-t'}>{check.usingOurNs ? 'Yes' : 'No'}</b>
          <span>A record</span><b>{check.a.join(', ') || '—'}</b>
          <span>Points here</span><b className={check.pointsHere ? 'ok-t' : 'bad-t'}>{check.pointsHere ? 'Yes' : 'No'}</b>
          <span>MX</span><b>{check.mx.join(', ') || '—'}</b>
        </div>}
      </Modal>}
      <DynamicDns zones={data.zones.map(z => z.zone)} focus={tab === 'ddns'} />
    </>
  );
}

function AddZone({ onClose, onDone }) {
  const { toast } = useUI();
  const [zone, setZone] = useState('');
  const go = async e => { e.preventDefault(); try { await api('/dns/zones', { method: 'POST', body: { zone } }); onClose(); onDone(); } catch (e) { toast(e.message, 'bad'); } };
  return <Modal title="Add DNS zone" onClose={onClose}><form onSubmit={go}>
    <label>Domain<input value={zone} onChange={e => setZone(e.target.value)} placeholder="example.com" autoFocus required /></label>
    <p className="muted small">Use this for domains whose website is hosted elsewhere but whose DNS you want here.</p>
    <div className="row-end"><button className="btn primary">Create</button></div></form></Modal>;
}

const empty = { name: '@', type: 'A', value: '', ttl: 3600, prio: 10 };

function ZoneEditor({ zone, types, onBack }) {
  const { toast } = useUI();
  const [z, setZ] = useState(null);
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  const [preview, setPreview] = useState(false);
  const [filter, setFilter] = useState('');
  const [reset, setReset] = useState(false);
  const load = () => api(`/dns/zones/${zone}`).then(setZ).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  if (!z) return <div className="center"><span className="spinner" /></div>;

  const save = async rec => {
    try {
      if (rec.id) await api(`/dns/zones/${zone}/records/${rec.id}`, { method: 'PUT', body: rec });
      else await api(`/dns/zones/${zone}/records`, { method: 'POST', body: rec });
      toast('Saved'); setEdit(null); load();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const rows = z.records.filter(r => !filter || r.type === filter);

  return (
    <>
      <div className="toolbar">
        <div className="actions"><button className="btn ghost" onClick={onBack}>← Zones</button><h2 style={{ margin: 0 }}>{zone}</h2></div>
        <div className="actions">
          <select value={filter} onChange={e => setFilter(e.target.value)}><option value="">All types</option>{types.map(t => <option key={t}>{t}</option>)}</select>
          <button className="btn ghost" onClick={() => setPreview(true)}>Zone file</button>
          <button className="btn danger-ghost" onClick={() => setReset(true)}>Reset to defaults</button>
          <button className="btn primary" onClick={() => setEdit({ ...empty })}>+ Add record</button>
        </div>
      </div>
      <section className="card flush">
        <table className="tbl">
          <thead><tr><th>Name</th><th>Type</th><th>Value</th><th>TTL</th><th></th></tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.id}>
              <td><code>{r.name === '@' ? zone : `${r.name}.${zone}`}</code></td>
              <td><span className="pill">{r.type}</span></td>
              <td className="wrap-cell">{(r.type === 'MX' || r.type === 'SRV') && <span className="muted">{r.prio} </span>}{r.value}</td>
              <td className="muted">{r.ttl}</td>
              <td className="actions"><button className="btn sm ghost" onClick={() => setEdit(r)}>Edit</button><button className="btn sm danger-ghost" onClick={() => setDel(r)}>Delete</button></td>
            </tr>
          ))}</tbody>
        </table>
      </section>
      {edit && <RecordModal rec={edit} zone={zone} types={types} onClose={() => setEdit(null)} onSave={save} />}
      {del && <Confirm title="Delete record?" danger confirmLabel="Delete" message={`${del.type} ${del.name} → ${del.value}`} onClose={() => setDel(null)}
        onConfirm={async () => { try { await api(`/dns/zones/${zone}/records/${del.id}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
      {reset && <Confirm title="Reset zone?" danger confirmLabel="Reset" message="All records are replaced with the defaults (A, www, mail, MX, SPF, DMARC, NS). DKIM records are kept." onClose={() => setReset(false)}
        onConfirm={async () => { try { await api(`/dns/zones/${zone}/reset`, { method: 'POST' }); load(); } catch (e) { toast(e.message, 'bad'); throw e; } }} />}
      {preview && <Modal title={`${zone}.db`} onClose={() => setPreview(false)} wide><pre className="log">{z.preview}</pre></Modal>}
    </>
  );
}

function RecordModal({ rec, zone, types, onClose, onSave }) {
  const [f, setF] = useState(rec);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const hint = { A: '103.178.160.174', AAAA: '2001:db8::1', CNAME: 'target.example.com', MX: `mail.${zone}`, TXT: 'v=spf1 ...', NS: 'ns1.example.com', SRV: 'weight port target  e.g. 5 5060 sip.example.com', CAA: '0 issue "letsencrypt.org"' }[f.type];
  return (
    <Modal title={rec.id ? 'Edit record' : 'Add record'} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); onSave(f); }}>
        <div className="grid-2 tight">
          <label>Type<select value={f.type} onChange={set('type')}>{types.map(t => <option key={t}>{t}</option>)}</select></label>
          <label>TTL<select value={f.ttl} onChange={set('ttl')}>{[300, 600, 1800, 3600, 14400, 86400].map(t => <option key={t} value={t}>{t}s</option>)}</select></label>
        </div>
        <label>Name<div className="inline"><input value={f.name} onChange={set('name')} placeholder="@ or sub" /><span className="muted suffix">.{zone}</span></div></label>
        {(f.type === 'MX' || f.type === 'SRV') && <label>Priority<input type="number" value={f.prio} onChange={set('prio')} /></label>}
        <label>Value<textarea rows={f.type === 'TXT' ? 4 : 1} value={f.value} onChange={set('value')} placeholder={hint} required /></label>
        <div className="row-end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
      </form>
    </Modal>
  );
}

function DynamicDns({ zones, focus }) {
  const { toast } = useUI();
  const [d, setD] = useState(null);
  const [host, setHost] = useState('');
  const [created, setCreated] = useState(null);
  const load = () => api('/dns/ddns/list').then(setD).catch(e => toast(e.message, 'bad'));
  useEffect(() => { load(); if (focus) setTimeout(() => document.getElementById('ddns')?.scrollIntoView({ behavior: 'smooth' }), 300); }, []);
  if (!d) return null;
  return (
    <section className="card" id="ddns" style={{ marginTop: 18 }}>
      <h2>Dynamic DNS</h2>
      <p className="muted small">Keep a hostname (e.g. <code>home.{zones[0] || 'yourdomain.com'}</code>) pointed at a changing IP such as your office or home connection. Your router or a script calls a secret URL and the A record updates.</p>
      <div className="inline"><input value={host} onChange={e => setHost(e.target.value)} placeholder={`office.${zones[0] || 'yourdomain.com'}`} style={{ maxWidth: 320 }} />
        <button className="btn primary" onClick={async () => { try { setCreated(await api('/dns/ddns', { method: 'POST', body: { host } })); setHost(''); load(); } catch (e) { toast(e.message, 'bad'); } }}>Create</button></div>
      {d.hosts.length > 0 && <table className="tbl" style={{ marginTop: 12 }}><thead><tr><th>Host</th><th>Current IP</th><th>Updated</th><th></th></tr></thead>
        <tbody>{d.hosts.map(h => <tr key={h.id}><td><b>{h.host}</b></td><td>{h.ip || <span className="muted">never</span>}</td><td className="muted small">{h.updated ? new Date(h.updated).toLocaleString() : '—'}</td>
          <td className="actions"><button className="btn sm danger-ghost" onClick={async () => { try { await api(`/dns/ddns/${h.id}`, { method: 'DELETE' }); load(); } catch (e) { toast(e.message, 'bad'); } }}>Delete</button></td></tr>)}</tbody></table>}
      {created && <Modal title={`Dynamic DNS — ${created.host}`} onClose={() => setCreated(null)} wide>
        <p>Update URL (keep it secret, shown once):</p>
        <pre className="log">{created.url}</pre><Copy text={created.url} />
        <p className="muted small">{created.note}</p>
        <p className="muted small">MikroTik: <code>/tool fetch url="{created.url}" check-certificate=no output=none</code> in a scheduler every 5 minutes. Linux cron: <code>*/5 * * * * curl -fsk "{created.url}"</code></p>
      </Modal>}
    </section>
  );
}
