// Tiny JSON store for panel state (admin-only panel, low write volume).
const fs = require('fs');
const path = require('path');

const FILE = process.env.STORE_FILE || path.join(__dirname, '..', '..', 'data', 'panel.json');
const empty = { domains: {}, databases: {}, settings: {} };

function load() {
  try { return { ...empty, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; }
  catch { return JSON.parse(JSON.stringify(empty)); }
}
let state = load();

function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

module.exports = {
  get: () => state,
  update(fn) { fn(state); save(); return state; },
};
