// File manager, jailed to /var/www/<domain>. Every path is resolved and checked against the site root
// (including symlink targets). Archive/extract run as the site user.
const express = require('express');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const multer = require('multer');
const v = require('../lib/validate');
const sys = require('../lib/system');
const store = require('../lib/store');
const { run, asUser } = require('../lib/exec');
const a = require('../lib/wrap');

const router = express.Router();
const UPLOAD_TMP = '/var/tmp/hostpanel-uploads';
fs.mkdirSync(UPLOAD_TMP, { recursive: true, mode: 0o700 });
const upload = multer({ dest: UPLOAD_TMP, limits: { fileSize: Infinity, files: 1000 } });
const MAX_EDIT = 3 * 1024 * 1024;

function bad(m, s = 400) { const e = new Error(m); e.status = s; return e; }
function siteOf(domainRaw) {
  const domain = v.domain(domainRaw);
  const rec = store.get().domains[domain];
  if (!rec) throw bad('Domain not found', 404);
  return { domain, rec, root: sys.siteRoot(domain) };
}
const inside = (root, p) => p === root || p.startsWith(root + path.sep);

// Resolve a user-supplied relative path safely. mustExist: also check the real path (symlinks).
async function resolve(root, rel, { mustExist = true } = {}) {
  rel = String(rel ?? '').replace(/\0/g, '');
  const p = path.resolve(root, '.' + path.sep + rel);
  if (!inside(root, p)) throw bad('Path outside the site folder');
  if (mustExist) {
    let real;
    try { real = await fsp.realpath(p); } catch { throw bad('Not found', 404); }
    if (!inside(root, real)) throw bad('Path outside the site folder');
  } else {
    let parent;
    try { parent = await fsp.realpath(path.dirname(p)); } catch { throw bad('Parent folder not found', 404); }
    if (!inside(root, parent)) throw bad('Path outside the site folder');
  }
  return p;
}
const relOf = (root, p) => path.relative(root, p) || '';
const safeName = n => { n = String(n || '').trim(); if (!n || n === '.' || n === '..' || /[\/\\\0]/.test(n) || n.length > 255) throw bad('Invalid name'); return n; };
const own = (rec, p) => run('chown', ['-R', `${rec.user}:www-data`, p]).catch(() => {});

router.get('/:domain/list', a(async (req, res) => {
  const { root } = siteOf(req.params.domain);
  const dir = await resolve(root, req.query.path || '');
  const st = await fsp.stat(dir);
  if (!st.isDirectory()) throw bad('Not a folder');
  const names = await fsp.readdir(dir);
  const items = [];
  for (const name of names) {
    try {
      const full = path.join(dir, name);
      const l = await fsp.lstat(full);
      const isLink = l.isSymbolicLink();
      const s = isLink ? await fsp.stat(full).catch(() => l) : l;
      items.push({ name, dir: s.isDirectory(), link: isLink, size: s.size, mtime: s.mtime, mode: (s.mode & 0o7777).toString(8) });
    } catch {}
  }
  items.sort((x, y) => (y.dir - x.dir) || x.name.localeCompare(y.name));
  res.json({ path: relOf(root, dir), items });
}));

router.get('/:domain/read', a(async (req, res) => {
  const { root } = siteOf(req.params.domain);
  const p = await resolve(root, req.query.path);
  const st = await fsp.stat(p);
  if (!st.isFile()) throw bad('Not a file');
  if (st.size > MAX_EDIT) throw bad('File too large to edit (max 3 MB). Download it instead.');
  const buf = await fsp.readFile(p);
  if (buf.includes(0)) throw bad('Binary file — download it instead.');
  res.json({ path: relOf(root, p), content: buf.toString('utf8'), mtime: st.mtime });
}));

router.post('/:domain/write', a(async (req, res) => {
  const { rec, root } = siteOf(req.params.domain);
  const p = await resolve(root, req.body.path, { mustExist: false });
  if (typeof req.body.content !== 'string' || req.body.content.length > MAX_EDIT) throw bad('Content too large');
  await fsp.writeFile(p + '.hp-tmp', req.body.content);
  await fsp.rename(p + '.hp-tmp', p);
  await own(rec, p);
  res.json({ ok: true });
}));

router.get('/:domain/download', a(async (req, res) => {
  const { root } = siteOf(req.params.domain);
  const p = await resolve(root, req.query.path);
  if (!(await fsp.stat(p)).isFile()) throw bad('Not a file');
  res.download(p, path.basename(p));
}));

router.post('/:domain/mkdir', a(async (req, res) => {
  const { rec, root } = siteOf(req.params.domain);
  const parent = await resolve(root, req.body.path || '');
  const p = path.join(parent, safeName(req.body.name));
  if (fs.existsSync(p)) throw bad('Already exists', 409);
  await fsp.mkdir(p);
  await own(rec, p);
  res.json({ ok: true });
}));

router.post('/:domain/touch', a(async (req, res) => {
  const { rec, root } = siteOf(req.params.domain);
  const parent = await resolve(root, req.body.path || '');
  const p = path.join(parent, safeName(req.body.name));
  if (fs.existsSync(p)) throw bad('Already exists', 409);
  await fsp.writeFile(p, '');
  await own(rec, p);
  res.json({ ok: true });
}));

router.post('/:domain/rename', a(async (req, res) => {
  const { root } = siteOf(req.params.domain);
  const from = await resolve(root, req.body.path);
  if (from === root) throw bad('Cannot rename the site folder');
  const to = path.join(path.dirname(from), safeName(req.body.name));
  if (fs.existsSync(to)) throw bad('A file with that name exists', 409);
  await fsp.rename(from, to);
  res.json({ ok: true });
}));

// Move or copy items into a target folder
router.post('/:domain/:op(move|copy)', a(async (req, res) => {
  const { rec, root } = siteOf(req.params.domain);
  const target = await resolve(root, req.body.target || '');
  if (!(await fsp.stat(target)).isDirectory()) throw bad('Target must be a folder');
  for (const item of [].concat(req.body.paths || [])) {
    const src = await resolve(root, item);
    if (src === root) throw bad('Cannot move the site folder');
    const dest = path.join(target, path.basename(src));
    if (inside(src, target)) throw bad('Cannot move a folder into itself');
    if (fs.existsSync(dest)) throw bad(`${path.basename(src)} already exists in target`, 409);
    if (req.params.op === 'move') await fsp.rename(src, dest);
    else { await fsp.cp(src, dest, { recursive: true, verbatimSymlinks: true }); await own(rec, dest); }
  }
  res.json({ ok: true });
}));

router.post('/:domain/delete', a(async (req, res) => {
  const { root } = siteOf(req.params.domain);
  const protectedDirs = ['', 'public_html', 'tmp'];
  for (const item of [].concat(req.body.paths || [])) {
    const p = path.resolve(root, '.' + path.sep + String(item));
    if (!inside(root, p)) throw bad('Path outside the site folder');
    if (protectedDirs.includes(relOf(root, p))) throw bad(`${relOf(root, p) || 'Site root'} cannot be deleted`);
    const parentReal = await fsp.realpath(path.dirname(p)).catch(() => null);
    if (!parentReal || !inside(root, parentReal)) throw bad('Path outside the site folder');
    await fsp.rm(p, { recursive: true, force: true });           // rm on a symlink removes only the link
  }
  res.json({ ok: true });
}));

router.post('/:domain/chmod', a(async (req, res) => {
  const { root } = siteOf(req.params.domain);
  const mode = String(req.body.mode || '');
  if (!/^[0-7]{3,4}$/.test(mode)) throw bad('Mode must be like 644 or 755');
  for (const item of [].concat(req.body.paths || [])) {
    const p = await resolve(root, item);
    await fsp.chmod(p, parseInt(mode, 8));
  }
  res.json({ ok: true });
}));

router.post('/:domain/upload', upload.array('files'), a(async (req, res) => {
  const cleanup = () => Promise.all((req.files || []).map(f => fsp.rm(f.path, { force: true })));
  try {
    const { rec, root } = siteOf(req.params.domain);
    const dir = await resolve(root, req.body.path || '');
    for (const f of req.files || []) {
      const dest = path.join(dir, safeName(path.basename(f.originalname)));
      await fsp.copyFile(f.path, dest);
      await own(rec, dest);
    }
    res.json({ ok: true, count: (req.files || []).length });
  } finally { await cleanup(); }
}));

// Compress selected items into a .zip (runs as the site user)
router.post('/:domain/compress', a(async (req, res) => {
  const { rec, root } = siteOf(req.params.domain);
  const dir = await resolve(root, req.body.path || '');
  const name = safeName(req.body.name || 'archive.zip').replace(/(\.zip)?$/, '.zip');
  const items = [];
  for (const item of [].concat(req.body.items || [])) {
    const p = await resolve(root, path.join(relOf(root, dir), safeName(item)));
    items.push(path.basename(p));
  }
  if (!items.length) throw bad('Select something to compress');
  await asUser(rec.user, 'zip', ['-r', '-q', '-y', name, '--', ...items], { cwd: dir, timeout: 1800000 });
  res.json({ ok: true, name });
}));

// Extract .zip / .tar.gz / .tgz / .tar (runs as the site user; zip-slip paths are rejected by unzip/tar)
router.post('/:domain/extract', a(async (req, res) => {
  const { rec, root } = siteOf(req.params.domain);
  const p = await resolve(root, req.body.path);
  const dest = path.dirname(p);
  const lower = p.toLowerCase();
  const o = { cwd: dest, timeout: 1800000 };
  // unzip exit code 1 = finished with warnings (e.g. Windows-made zips with non-ASCII names) — files are extracted
  if (lower.endsWith('.zip')) await asUser(rec.user, 'unzip', ['-o', '-q', p, '-d', dest], o).catch(e => { if (e.code !== 1) throw e; });
  else if (/\.(tar\.gz|tgz)$/.test(lower)) await asUser(rec.user, 'tar', ['-xzf', p, '-C', dest, '--no-same-owner', '--no-same-permissions'], o);
  else if (lower.endsWith('.tar')) await asUser(rec.user, 'tar', ['-xf', p, '-C', dest, '--no-same-owner', '--no-same-permissions'], o);
  else throw bad('Supported: .zip, .tar, .tar.gz, .tgz');
  res.json({ ok: true });
}));

// Disk usage explorer: size of each child of a folder
router.get('/:domain/du', a(async (req, res) => {
  const { root } = siteOf(req.params.domain);
  const dir = await resolve(root, req.query.path || '');
  if (!(await fsp.stat(dir)).isDirectory()) throw bad('Not a folder');
  const out = await run('du', ['-b', '--max-depth=1', '-x', dir], { timeout: 180000 }).catch(e => e.message);
  const items = String(out).split('\n').filter(l => /^\d+\t/.test(l)).map(l => {
    const [size, p] = l.split('\t');
    return { name: p === dir ? '.' : path.basename(p), path: relOf(root, p), size: Number(size) };
  });
  const total = items.find(i => i.name === '.')?.size || 0;
  // loose files in this folder
  let files = 0;
  for (const n of await fsp.readdir(dir)) { try { const s = await fsp.lstat(path.join(dir, n)); if (s.isFile()) files += s.size; } catch {} }
  res.json({ path: relOf(root, dir), total, files, items: items.filter(i => i.name !== '.').sort((x, y) => y.size - x.size) });
}));

router.post('/:domain/fix-permissions', a(async (req, res) => {
  const { domain, rec } = siteOf(req.params.domain);
  await sys.fixPerms(domain, rec.user);
  res.json({ ok: true });
}));

module.exports = router;
