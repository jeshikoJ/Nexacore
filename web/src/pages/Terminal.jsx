import React, { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

export default function Terminal() {
  const box = useRef(null);
  const [status, setStatus] = useState('connecting');
  const [n, setN] = useState(0);

  useEffect(() => {
    const term = new XTerm({ cursorBlink: true, fontSize: 14, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', theme: { background: '#000000', foreground: '#f2f2f2', cursor: '#ffffff', selectionBackground: '#555555', black:'#000000', red:'#ffffff', green:'#ffffff', yellow:'#dddddd', blue:'#ffffff', magenta:'#ffffff', cyan:'#ffffff', white:'#ffffff', brightBlack:'#888888', brightRed:'#ffffff', brightGreen:'#ffffff', brightYellow:'#ffffff', brightBlue:'#ffffff', brightMagenta:'#ffffff', brightCyan:'#ffffff', brightWhite:'#ffffff' }, scrollback: 5000 });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box.current);
    fit.fit();
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/terminal`);
    const sendSize = () => { if (ws.readyState === 1) ws.send(`\x00resize:${term.cols}x${term.rows}`); };
    ws.onopen = () => { setStatus('connected'); sendSize(); term.focus(); };
    ws.onmessage = e => term.write(typeof e.data === 'string' ? e.data : new Uint8Array(e.data));
    ws.onclose = () => { setStatus('closed'); term.write('\r\n\x1b[33m[session closed]\x1b[0m\r\n'); };
    ws.onerror = () => setStatus('error');
    const d = term.onData(data => ws.readyState === 1 && ws.send(data));
    const onResize = () => { fit.fit(); sendSize(); };
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); d.dispose(); ws.close(); term.dispose(); };
  }, [n]);

  return (
    <>
      <div className="toolbar">
        <p className="muted small">Root shell on the server. Everything you type runs as <b>root</b> — be careful. <span className={'pill ' + (status === 'connected' ? 'ok' : 'bad')}>{status}</span></p>
        <button className="btn sm" onClick={() => { setStatus('connecting'); setN(x => x + 1); }}>New session</button>
      </div>
      <div className="term-box" ref={box} key={n} />
    </>
  );
}
