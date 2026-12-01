// Fetch wrapper: JSON in/out, cookie auth, throws Error(message) on failure.
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') window.dispatchEvent(new Event('hp-logout'));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Poll a background job until it finishes
export async function waitJob(id, onUpdate) {
  for (;;) {
    const job = await api('/jobs/' + id);
    onUpdate?.(job);
    if (job.status !== 'running') return job;
    await new Promise(r => setTimeout(r, 1500));
  }
}

export const fmtBytes = b => {
  if (!b && b !== 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let n = Number(b);
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i ? 2 : n < 100 && i ? 1 : 0)} ${u[i]}`;
};
export const fmtUptime = s => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};

// Open phpMyAdmin already logged in (single-use link from the panel), like cPanel
export async function openPhpMyAdmin() {
  const w = window.open('about:blank', '_blank');          // open now so popup blockers allow it
  try {
    const r = await api('/databases/pma-sso', { method: 'POST' });
    if (w) w.location.href = r.url; else location.href = r.url;
  } catch (e) {
    if (w) w.close();
    alert('Could not open phpMyAdmin: ' + e.message);
  }
}
// Open a quick link: phpMyAdmin uses single sign-on, everything else opens directly
export const openExternal = to => (to === '/phpmyadmin/' ? openPhpMyAdmin() : window.open(to, '_blank'));
