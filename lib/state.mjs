// Where agent-miner keeps its data. Everything is JSON under one folder, outside any
// repo, so every worktree of a project and every project share it:
//   $AGENT_MINER_HOME (default ~/.agent-miner)
//     dash-token                         token for remote (Tailscale) access
//     projects/<project>/
//       project.json                     where the project lives (written by `agent-miner up`)
//       board.json                       phases and tasks
//       agents/<agent>/hook.json         last hook event: status, activity, prompt, tmux pane
//       agents/<agent>/status.json       last statusline input: model, context window, cost, limits
//       agents/<agent>/sessions/<id>.json   cost per Claude session (summed for totals)
//       agents/<agent>/events.jsonl      recent events (trimmed)
//       tests/<id>.json                  test runs (written by the project's test script)
import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

export const HOME = process.env.AGENT_MINER_HOME || join(homedir(), '.agent-miner');
export const PROJECTS_DIR = join(HOME, 'projects');

export const safeName = (s, fallback = 'x') => String(s || '').replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^\.+/, '').slice(0, 60) || fallback;

// A folder/project name from free text: "Balık Oyunu" → "balik-oyunu".
export function slug(text) {
  const tr = { ı: 'i', İ: 'i', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ş: 's', Ş: 's', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c' };
  return safeName(String(text || '').replace(/[ıİğĞüÜşŞöÖçÇ]/g, (c) => tr[c]).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''), '');
}

export function projectDir(project) {
  return join(PROJECTS_DIR, safeName(project));
}

export function listProjects() {
  try {
    return readdirSync(PROJECTS_DIR).filter((p) => statSync(join(PROJECTS_DIR, p)).isDirectory()).sort();
  } catch {
    return [];
  }
}

// The agent a hook or statusline call belongs to. Set by `agent-miner up`; a session
// started by hand gets "adhoc-<folder>" in project "adhoc".
export function identity(cwd) {
  return {
    project: safeName(process.env.AGENT_MINER_PROJECT || 'adhoc'),
    agent: safeName(process.env.AGENT_MINER_AGENT || `adhoc-${basename(cwd || process.cwd())}`),
    role: process.env.AGENT_MINER_ROLE || null,
  };
}

export function agentDir(project, agent) {
  const dir = join(projectDir(project), 'agents', safeName(agent));
  mkdirSync(join(dir, 'sessions'), { recursive: true });
  return dir;
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Write to a temp file and rename so readers never see half a file.
export function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
}

export function appendEvent(dir, event) {
  const file = join(dir, 'events.jsonl');
  appendFileSync(file, JSON.stringify(event) + '\n');
  try {
    if (statSync(file).size > 256 * 1024) {
      const lines = readFileSync(file, 'utf8').trim().split('\n').slice(-200);
      writeFileSync(file, lines.join('\n') + '\n');
    }
  } catch {}
}

export async function readStdinJson() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  try {
    return JSON.parse(data);
  } catch {
    return {};
  }
}

export function clip(text, n = 160) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
