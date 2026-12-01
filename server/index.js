require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { router: authRouter, requireAuth } = require('./routes/auth');

const app = express();
app.set('trust proxy', 'loopback');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Public Dynamic DNS update endpoint (token auth, rate limited)
app.get('/ddns/update', require('express-rate-limit').rateLimit({ windowMs: 60000, limit: 30 }), require('./routes/dns').publicUpdate);

app.use('/api/auth', authRouter);
app.use('/api', requireAuth);
app.use('/api/stats', require('./routes/stats'));
app.use('/api/domains', require('./routes/domains'));
app.use('/api/php', require('./routes/php'));
app.use('/api/ssl', require('./routes/ssl'));
app.use('/api/databases', require('./routes/databases'));
app.use('/api/wordpress', require('./routes/wordpress'));
app.use('/api/jobs', require('./routes/jobs'));
app.use('/api/dns', require('./routes/dns'));
app.use('/api/email', require('./routes/email'));
app.use('/api/malware', require('./routes/malware'));
app.use('/api/files', require('./routes/sqlimport'));
app.use('/api/files', require('./routes/files'));
app.use('/api/node', require('./routes/node'));
app.use('/api/mongo', require('./routes/mongo'));
app.use('/api/web', require('./routes/web'));
app.use('/api/ftp', require('./routes/ftp'));
app.use('/api/cron', require('./routes/cron'));
app.use('/api/ssh', require('./routes/ssh'));
app.use('/api/git', require('./routes/git'));
app.use('/api/metrics', require('./routes/metrics'));
app.use('/api/security', require('./routes/security'));
app.use('/api/postgres', require('./routes/postgres'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// React UI
const dist = path.join(__dirname, '..', 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// Error handler
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'Server error' });
});

const port = Number(process.env.PORT || 3080);
const server = app.listen(port, '127.0.0.1', () => console.log(`NexaCore API on 127.0.0.1:${port}`));
require('./routes/terminal').attach(server);   // WebSocket terminal at /api/terminal
require('./routes/stats').startSampler();
require('./routes/wordpress').startScheduler();
require('./lib/autossl').start(); require('./lib/malware').start();   // automatic SSL for every domain

// One-time migration: DNS zones for domains created before the DNS module existed
(async () => {
  const store = require('./lib/store');
  const dns = require('./lib/dns');
  if (!dns.installed() || store.get().settings.dnsMigrated) return;
  for (const d of Object.values(store.get().domains)) {
    if (d.parent || store.get().dns?.[d.domain]) continue;
    try { await dns.createZone(d.domain, { www: d.www !== false }); console.log(`DNS zone created for ${d.domain}`); }
    catch (e) { console.error(`DNS zone for ${d.domain}:`, e.message); }
  }
  store.update(s => { s.settings.dnsMigrated = true; });
})();
