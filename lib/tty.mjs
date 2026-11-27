// A real terminal in the browser: a WebSocket (implemented here, no dependencies) bridged
// to `tmux` attached to one agent's window, through lib/pty-bridge.py (or `script`).
// Each browser terminal gets its own grouped tmux session, so it can show its own window
// and is destroyed when the browser closes it; the agent keeps running.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const BRIDGE = fileURLToPath(new URL('./pty-bridge.py', import.meta.url));
const hasPython = spawnSync('python3', ['-c', 'import pty'], { stdio: 'ignore' }).status === 0;

function accept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) return false;
  const hash = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${hash}\r\n\r\n`);
  return true;
}

function frame(opcode, payload) {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len])
    : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255])
    : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(len)); return b; })()]);
  return Buffer.concat([head, payload]);
}

// Parses client frames (always masked) out of a growing buffer.
function reader(onMessage, onClose) {
  let buf = Buffer.alloc(0), parts = [];
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 20) return onClose();
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let data = buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) { const m = buf.subarray(off, off + 4); data = Buffer.from(data.map((b, i) => b ^ m[i & 3])); }
      buf = buf.subarray(need);
      if (op === 8) return onClose();
      if (op === 9) { onMessage(null, data); continue; } // ping
      if (op === 0 || op === 1 || op === 2) {
        parts.push(data);
        if (fin) { onMessage(Buffer.concat(parts)); parts = []; }
      }
    }
  };
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// target: "<session>:<window>" of the agent.
export function openTerminal(req, socket, target, cols, rows) {
  if (!accept(req, socket)) return socket.destroy();
  const [session, win] = target.split(':');
  const name = `am-web-${randomBytes(4).toString('hex')}`;
  const tmuxArgs = ['tmux', 'new-session', '-t', session, '-s', name, ';',
    'set-option', '-q', 'destroy-unattached', 'on', ';', 'set-option', '-q', 'status', 'off', ';', 'set-option', '-q', 'mouse', 'on', ';',
    'select-window', '-t', `${name}:${win}`];
  const env = { ...process.env, TERM: 'xterm-256color', LANG: process.env.LANG || 'en_US.UTF-8' };
  delete env.TMUX; delete env.TMUX_PANE;
  cols = Math.max(20, Math.min(400, cols | 0 || 100)); rows = Math.max(5, Math.min(200, rows | 0 || 30));
  let child;
  if (hasPython) {
    child = spawn('python3', [BRIDGE, String(cols), String(rows), ...tmuxArgs], { env, stdio: ['pipe', 'pipe', 'ignore', 'pipe'] });
  } else {
    // Without Python: `script` gives a terminal but cannot be resized afterwards.
    const cmd = `stty rows ${rows} cols ${cols}; exec ${tmuxArgs.map(q).join(' ')}`;
    const args = process.platform === 'darwin' ? ['-q', '/dev/null', 'sh', '-c', cmd] : ['-qfc', cmd, '/dev/null'];
    child = spawn('script', args, { env, stdio: ['pipe', 'pipe', 'ignore'] });
  }
  const send = (op, data) => { if (!socket.destroyed) socket.write(frame(op, data)); };
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    try { child.kill('SIGHUP'); } catch {}
    spawn('tmux', ['kill-session', '-t', name], { env, stdio: 'ignore' }).on('error', () => {});
    if (!socket.destroyed) { try { socket.end(frame(8, Buffer.alloc(0))); } catch {} }
  };
  child.stdout.on('data', (d) => send(2, d));
  child.on('exit', close);
  child.on('error', close);
  socket.on('data', reader((msg, ping) => {
    if (ping) return send(10, ping);
    // Text messages: "i<input>" types, "r<cols>,<rows>" resizes.
    const s = msg.toString('utf8');
    if (s[0] === 'i') child.stdin.write(s.slice(1));
    else if (s[0] === 'r') {
      const [c, r] = s.slice(1).split(',').map(Number);
      if (c > 0 && r > 0 && child.stdio[3]) child.stdio[3].write(`${c} ${r}\n`);
    }
  }, close));
  socket.on('close', close);
  socket.on('error', close);
}
