// Shared helpers for pages: domain picker (remembered per browser tab) and hash-routed tabs.
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export function useDomains() {
  const [domains, setDomains] = useState(null);
  const [domain, setDomainState] = useState(() => { try { return sessionStorage.getItem('hp-domain') || ''; } catch { return ''; } });
  useEffect(() => {
    api('/domains').then(d => {
      const list = d.domains.map(x => x.domain);
      setDomains(list);
      setDomainState(cur => (list.includes(cur) ? cur : list[0] || ''));
    }).catch(() => setDomains([]));
  }, []);
  const setDomain = d => { setDomainState(d); try { sessionStorage.setItem('hp-domain', d); sessionStorage.setItem('hp-fm-domain', d); } catch {} };
  return [domain, setDomain, domains];
}

export const DomainPicker = ({ domains, value, onChange }) => (
  <label className="inline-label">Domain
    <select value={value} onChange={e => onChange(e.target.value)}>{domains.map(d => <option key={d}>{d}</option>)}</select>
  </label>
);

export const Tabs = ({ tabs, active, base }) => (
  <div className="tabs page-tabs">{tabs.map(([id, label]) => <a key={id} href={`#${base}/${id}`} className={id === active ? 'active' : ''}>{label}</a>)}</div>
);
