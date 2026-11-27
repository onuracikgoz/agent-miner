// Reads what the hooks and statusline wrote and turns it into one view per agent.
import { execFile } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { projectDir, readJson, safeName } from './state.mjs';
import { livePanes } from './tmux.mjs';

const run = promisify(execFile);

const branchCache = new Map();
async function branchOf(cwd) {
  if (!cwd) return null;
  const hit = branchCache.get(cwd);
  if (hit && Date.now() - hit.at < 5000) return hit.value;
  let value = null;
  try {
    value = (await run('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 3000 })).stdout.trim();
    if (value === 'HEAD') value = `(detached ${(await run('git', ['-C', cwd, 'rev-parse', '--short', 'HEAD'])).stdout.trim()})`;
  } catch {}
  branchCache.set(cwd, { at: Date.now(), value });
  return value;
}

async function tailEvents(dir, n = 30) {
  try {
    const text = await readFile(join(dir, 'events.jsonl'), 'utf8');
    return text.trim().split('\n').slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
  } catch {
    return [];
  }
}

async function costs(dir) {
  const today = new Date().toISOString().slice(0, 10);
  let total = 0, day = 0, sessions = 0;
  try {
    for (const f of await readdir(join(dir, 'sessions'))) {
      const s = readJson(join(dir, 'sessions', f));
      if (!s) continue;
      sessions++;
      total += s.usd || 0;
      if (s.day === today) day += s.usd || 0;
    }
  } catch {}
  return { total, today: day, sessions };
}

const ORDER = { working: 0, waiting: 1, idle: 2, unknown: 3, offline: 4, ended: 5 };

export async function collectAgents(project, panes) {
  panes ||= await livePanes();
  const base = join(projectDir(project), 'agents');
  let names = [];
  try { names = await readdir(base); } catch {}
  const agents = [];
  for (const name of names) {
    const dir = join(base, name);
    if (!(await stat(dir).catch(() => null))?.isDirectory()) continue;
    const hook = readJson(join(dir, 'hook.json'), {});
    const status = readJson(join(dir, 'status.json'), {});
    const pane = hook.pane ? panes.get(hook.pane) : null;
    let state = hook.status || 'unknown';
    if (state !== 'ended' && hook.pane && !pane) state = 'offline';
    else if (pane && /^-?(zsh|bash|sh|fish)$/.test(pane.cmd || '')) state = 'ended'; // pane is back at a shell prompt
    agents.push({
      name,
      project,
      role: hook.role,
      state,
      activity: hook.activity,
      lastPrompt: hook.lastPrompt,
      lastPromptAt: hook.lastPromptAt,
      lastMessage: hook.lastMessage,
      cwd: hook.cwd,
      branch: await branchOf(hook.cwd),
      pane: hook.pane,
      paneTarget: pane?.target || null,
      canSend: Boolean(pane),
      updatedAt: [hook.updatedAt, status.updatedAt].filter(Boolean).sort().pop() || null,
      model: status.model,
      context: status.context || null,
      cost: { session: status.cost?.usd ?? null, linesAdded: status.cost?.linesAdded, linesRemoved: status.cost?.linesRemoved, ...(await costs(dir)) },
      rateLimits: status.rateLimits || null,
      events: await tailEvents(dir),
    });
  }
  agents.sort((a, b) => (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9) || a.name.localeCompare(b.name));
  return agents;
}

export async function collectTests(project, n = 15) {
  const dir = join(projectDir(project), 'tests');
  try {
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort().slice(-n).reverse();
    return files.map((f) => readJson(join(dir, f))).filter(Boolean);
  } catch {
    return [];
  }
}

// The live tmux pane of an agent, or null when it is not running in tmux.
export async function agentPane(project, agent) {
  const hook = readJson(join(projectDir(project), 'agents', safeName(agent), 'hook.json'));
  if (!hook?.pane) return null;
  const panes = await livePanes();
  return panes.has(hook.pane) ? hook.pane : null;
}
