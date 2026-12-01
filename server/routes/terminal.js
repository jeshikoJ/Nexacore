// Web terminal: root shell over a WebSocket (xterm.js in the browser, node-pty on the server).
// Auth = the same session cookie as the panel (+ Origin check against cross-site WebSocket hijacking).
const jwt = require('jsonwebtoken');
const cookie = require('cookie');

function attach(server) {
  let WebSocketServer, pty;
  try { ({ WebSocketServer } = require('ws')); pty = require('@homebridge/node-pty-prebuilt-multiarch'); }
  catch (e) { console.error('Terminal disabled:', e.message); return; }
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    if (!req.url.startsWith('/api/terminal')) return socket.destroy();
    try {
      const c = cookie.parse(req.headers.cookie || '');
      jwt.verify(c.hp_session, process.env.JWT_SECRET);
      const origin = req.headers.origin ? new URL(req.headers.origin).host : '';
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      if (!origin || origin !== host) throw new Error('bad origin');
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, ws => {
      const shell = pty.spawn('/bin/bash', ['-l'], {
        name: 'xterm-256color', cols: 120, rows: 32, cwd: '/root',
        env: { ...process.env, TERM: 'xterm-256color', HOME: '/root', JWT_SECRET: '', ADMIN_HASH: '' },
      });
      console.log(`Terminal opened from ${req.headers['x-forwarded-for'] || req.socket.remoteAddress}`);
      shell.onData(d => { try { ws.send(d); } catch {} });
      shell.onExit(() => { try { ws.close(); } catch {} });
      ws.on('message', raw => {
        const msg = raw.toString();
        if (msg.startsWith('\x00resize:')) {
          const [cols, rows] = msg.slice(8).split('x').map(Number);
          if (cols > 0 && rows > 0 && cols < 1000 && rows < 500) shell.resize(cols, rows);
        } else shell.write(msg);
      });
      ws.on('close', () => { try { shell.kill(); } catch {} });
    });
  });
}

module.exports = { attach };
