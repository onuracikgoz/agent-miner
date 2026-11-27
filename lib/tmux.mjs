// Small wrappers over the tmux CLI. tmux owns each agent's terminal, which is what
// lets the dashboard type into it.
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const tmux = (...args) => run('tmux', args, { timeout: 5000 });
export const tmuxSync = (...args) => execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export async function livePanes() {
  try {
    const { stdout } = await tmux('list-panes', '-a', '-F', '#{pane_id}|~|#{pane_current_command}|~|#{session_name}:#{window_name}');
    const map = new Map();
    for (const line of stdout.trim().split('\n')) {
      const [id, cmd, target] = line.split('|~|');
      if (id) map.set(id, { cmd, target });
    }
    return map;
  } catch {
    return new Map();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Bracketed paste keeps a multi-line prompt in one message; Enter then submits it.
// If the agent is busy, Claude Code queues it until the current turn ends.
export async function sendText(pane, text) {
  const buffer = `agentminer-${process.pid}-${Date.now()}`;
  await tmux('set-buffer', '-b', buffer, '--', text);
  await tmux('paste-buffer', '-p', '-d', '-b', buffer, '-t', pane);
  await sleep(250);
  await tmux('send-keys', '-t', pane, 'Enter');
}

export const KEYS = { escape: 'Escape', enter: 'Enter', 'ctrl-c': 'C-c', 'shift-tab': 'BTab', up: 'Up', down: 'Down', '1': '1', '2': '2', '3': '3' };

export async function sendKey(pane, key) {
  if (!KEYS[key]) throw new Error(`Bilinmeyen tuş: ${key}`);
  await tmux('send-keys', '-t', pane, KEYS[key]);
}

export async function capture(pane, lines = 60) {
  const { stdout } = await tmux('capture-pane', '-p', '-J', '-t', pane, '-S', `-${lines}`);
  return stdout.replace(/\s+$/, '');
}

export function hasSession(name) {
  try {
    tmuxSync('has-session', '-t', name);
    return true;
  } catch {
    return false;
  }
}

export function windowNames(session) {
  try {
    return tmuxSync('list-windows', '-t', session, '-F', '#{window_name}').trim().split('\n');
  } catch {
    return [];
  }
}
