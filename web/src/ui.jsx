// Shared UI pieces: modal, usage bar, sparkline, job log, toast.
import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { waitJob } from './api.js';

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={e => e.target === e.currentTarget && onClose?.()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <div className="modal-head"><h3>{title}</h3>{onClose && <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>}</div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Bar({ label, used, total, fmt = x => x, right }) {
  const pct = total ? Math.min(100, (used / total) * 100) : 0;
  const tone = pct > 90 ? 'bad' : pct > 75 ? 'warn' : 'ok';
  return (
    <div className="usage">
      <div className="usage-top"><span>{label}</span><span className="muted">{right ?? `${fmt(used)} / ${total ? fmt(total) : '∞'} ${total ? `(${pct.toFixed(1)}%)` : ''}`}</span></div>
      <div className="bar"><div className={'bar-fill ' + tone} style={{ width: pct + '%' }} /></div>
    </div>
  );
}

export function Spark({ data, max = 100, height = 60, label, value }) {
  const w = 300;
  const pts = data.length > 1 ? data.map((v, i) => `${(i / (data.length - 1)) * w},${height - (Math.min(v, max) / max) * (height - 4) - 2}`).join(' ') : '';
  return (
    <div className="spark">
      <div className="spark-top"><span>{label}</span><strong>{value}</strong></div>
      <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" height={height}>
        {pts && <polygon points={`0,${height} ${pts} ${w},${height}`} className="spark-area" />}
        {pts && <polyline points={pts} className="spark-line" />}
      </svg>
    </div>
  );
}

const Ctx = createContext(null);
export const useUI = () => useContext(Ctx);

export function UIProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [job, setJob] = useState(null);
  const doneRef = useRef(null);

  const toast = useCallback((msg, type = 'ok') => {
    const id = Math.random();
    setToasts(t => [...t, { id, msg, type }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 5000);
  }, []);

  // Open a live log window for a background job; resolves when it ends
  const runJob = useCallback((id, title) => new Promise(resolve => {
    setJob({ id, title, status: 'running', log: [] });
    doneRef.current = resolve;
    waitJob(id, j => setJob(prev => prev && { ...prev, ...j })).then(j => {
      toast(`${j.title}: ${j.status === 'done' ? 'completed' : 'failed'}`, j.status === 'done' ? 'ok' : 'bad');
      resolve(j);
    }).catch(e => { toast(e.message, 'bad'); resolve(null); });
  }), [toast]);

  return (
    <Ctx.Provider value={{ toast, runJob }}>
      {children}
      {job && <JobModal job={job} onClose={() => setJob(null)} />}
      <div className="toasts">{toasts.map(t => <div key={t.id} className={'toast ' + t.type}>{t.msg}</div>)}</div>
    </Ctx.Provider>
  );
}

function JobModal({ job, onClose }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [job.log?.length]);
  return (
    <Modal title={job.title} onClose={onClose} wide>
      <div className={'job-status ' + job.status}>{job.status === 'running' ? <><span className="spinner" /> Running…</> : job.status === 'done' ? '✔ Completed' : '✖ Failed'}</div>
      <pre className="log" ref={ref}>{(job.log || []).join('\n') || 'Starting…'}</pre>
      {job.result?.adminPass && (
        <div className="secret">
          <div><b>Admin URL:</b> <a href={job.result.adminUrl} target="_blank" rel="noreferrer">{job.result.adminUrl}</a></div>
          <div><b>Username:</b> <code>{job.result.adminUser}</code></div>
          <div><b>Password:</b> <code>{job.result.adminPass}</code> <span className="muted">— save it now</span></div>
        </div>
      )}
      <div className="row-end"><button className="btn" onClick={onClose}>{job.status === 'running' ? 'Run in background' : 'Close'}</button></div>
    </Modal>
  );
}

export function Confirm({ title, message, danger, confirmLabel = 'Confirm', onConfirm, onClose, children }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <p>{message}</p>
      {children}
      <div className="row-end">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className={'btn ' + (danger ? 'danger' : 'primary')} disabled={busy}
          onClick={async () => { setBusy(true); try { await onConfirm(); onClose(); } finally { setBusy(false); } }}>{confirmLabel}</button>
      </div>
    </Modal>
  );
}

export const Copy = ({ text }) => {
  const [ok, setOk] = useState(false);
  return <button className="btn sm ghost" onClick={() => { navigator.clipboard?.writeText(text); setOk(true); setTimeout(() => setOk(false), 1200); }}>{ok ? 'Copied' : 'Copy'}</button>;
};
