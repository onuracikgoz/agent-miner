// agent-miner dashboard: http://127.0.0.1:7380 (local only by default). No dependencies.
// Reads the JSON the hooks and statusline write under ~/.agent-miner, keeps the task
// boards, and types prompts into agents' tmux panes.
//   node dashboard/serve.mjs
//   PORT=7380  HOST=127.0.0.1[,100.x.y.z]  AGENT_MINER_TOKEN=...
// HOST can list several addresses (loopback and the Tailscale IP). Connections that
// arrive on a non-loopback address must carry the token; the Mac's own browser does not.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { readFile, rm } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentPane, collectAgents, collectTests } from '../lib/agents.mjs';
import * as B from '../lib/board.mjs';
import { HOME, listProjects, projectDir, readJson, safeName, slug } from '../lib/state.mjs';
import { capture, livePanes, sendKey, sendText } from '../lib/tmux.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const CLI = fileURLToPath(new URL('../bin/agent-miner', import.meta.url));
const run = promisify(execFile);

// Runs the agent-miner CLI (new, init, up) and returns its output.
async function cli(...args) {
  try {
    const { stdout, stderr } = await run(process.execPath, [CLI, ...args], { timeout: 120_000, cwd: homedir() });
    return (stdout + stderr).trim();
  } catch (e) {
    throw new Error(((e.stdout || '') + (e.stderr || '')).trim() || e.message);
  }
}

const remoteCache = new Map();
async function githubUrl(repo) {
  if (!repo) return null;
  if (remoteCache.has(repo)) return remoteCache.get(repo);
  let url = null;
  try {
    const r = (await run('git', ['-C', repo, 'remote', 'get-url', 'origin'])).stdout.trim();
    const m = r.match(/github\.com[:/](.+?)(\.git)?$/);
    url = m ? `https://github.com/${m[1]}` : null;
  } catch {}
  remoteCache.set(repo, url);
  return url;
}
const port = Number(process.env.PORT || 7380);
const hosts = String(process.env.HOST || '127.0.0.1').split(',').map((h) => h.trim()).filter(Boolean);
const readText = (f) => { try { return readFileSync(f, 'utf8').trim(); } catch { return ''; } };
// The token comes from the env or from ~/.agent-miner/dash-token (`agent-miner phone` creates it).
const token = process.env.AGENT_MINER_TOKEN || readText(join(HOME, 'dash-token'));
const isLoopback = (a) => ['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1'].includes(a);
if (hosts.some((h) => !isLoopback(h)) && !token) {
  console.error('HOST yerel değil. Dışarıya açmak için AGENT_MINER_TOKEN=<uzun-rastgele-metin> ver ya da `agent-miner phone` çalıştır.');
  process.exit(1);
}

// Aliases Claude Code's /model command accepts.
const MODELS = ['haiku', 'sonnet', 'opus', 'default'];

const DISPATCH_PROMPT = `Otomatik dağıtım açıldı. \`agent-miner board\` ve \`agent-miner agents\` ile durumu oku, boşta olan ajanlara sıradaki görevleri ver ve akışı yürüt (kuralların ajan tanımında).`;

// Slash commands the agents can run besides Claude Code's own: custom commands and skills
// from the project's and the user's .claude folders. Shown as suggestions in the prompt box.
function frontDesc(file) {
  const m = readText(file).match(/^---\n([\s\S]*?)\n---/);
  const d = m && m[1].match(/^description:\s*(.+)$/m);
  return d ? d[1].replace(/^["']|["']$/g, '').slice(0, 120) : '';
}
function customCommands(repo) {
  const out = new Map();
  for (const base of [repo && join(repo, '.claude'), join(homedir(), '.claude')].filter(Boolean)) {
    const walk = (dir, prefix) => {
      if (!existsSync(dir)) return;
      for (const f of readdirSync(dir)) {
        const full = join(dir, f);
        if (statSync(full).isDirectory()) walk(full, prefix + f + ':');
        else if (f.endsWith('.md')) { const name = prefix + f.slice(0, -3); if (!out.has(name)) out.set(name, frontDesc(full)); }
      }
    };
    try { walk(join(base, 'commands'), ''); } catch {}
    try {
      const sk = join(base, 'skills');
      if (existsSync(sk)) for (const f of readdirSync(sk)) {
        const file = join(sk, f, 'SKILL.md');
        if (existsSync(file) && !out.has(f)) out.set(f, frontDesc(file));
      }
    } catch {}
  }
  return [...out].map(([name, desc]) => ({ name, desc })).sort((a, b) => a.name.localeCompare(b.name));
}

async function projectState(project) {
  const panes = await livePanes();
  const agents = await collectAgents(project, panes);
  const info = readJson(join(projectDir(project), 'project.json'));
  return {
    project,
    info: info ? { ...info, github: await githubUrl(info.repo), commands: customCommands(info.repo) } : null,
    agents,
    tests: await collectTests(project),
    board: B.loadBoard(project),
    statuses: B.STATUSES,
  };
}

// Plan limits are per account; take the freshest any agent reported.
async function accountLimits(panes) {
  let best = null;
  for (const p of listProjects()) {
    for (const a of await collectAgents(p, panes)) {
      if (a.rateLimits && (!best || (a.updatedAt || '') > best.at)) best = { at: a.updatedAt || '', value: a.rateLimits };
    }
  }
  return best?.value || null;
}

async function overview() {
  const panes = await livePanes();
  const projects = [];
  let today = 0;
  for (const name of listProjects()) {
    const agents = await collectAgents(name, panes);
    const board = B.loadBoard(name);
    today += agents.reduce((n, a) => n + (a.cost?.today || 0), 0);
    projects.push({
      name,
      working: agents.filter((a) => a.state === 'working').length,
      waiting: agents.filter((a) => a.state === 'waiting').length,
      agents: agents.length,
      tasks: board.tasks.length,
      open: board.tasks.filter((t) => !['passed', 'merged'].includes(t.status)).length,
      auto: board.auto,
    });
  }
  return { now: new Date().toISOString(), projects, today, rateLimits: await accountLimits(panes) };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 200_000) reject(new Error('too large')); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); } });
  });
}

function authorized(req, url) {
  // Block other websites (CSRF, DNS rebinding): loopback must be addressed as loopback,
  // anything else needs the token.
  const hostHeader = String(req.headers.host || '').replace(/:\d+$/, '');
  if (isLoopback(req.socket.localAddress)) return ['127.0.0.1', 'localhost', '[::1]'].includes(hostHeader);
  const given = req.headers['x-am-token'] || url.searchParams.get('token') || (String(req.headers.cookie || '').match(/amtoken=([^;]+)/) || [])[1];
  return Boolean(token) && given === token;
}

const json = (res, code, body) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));

function projectOf(v) {
  const p = safeName(v || '', '');
  if (!p || !listProjects().includes(p)) throw Object.assign(new Error(`Proje yok: ${v}`), { code: 404 });
  return p;
}

async function paneOf(project, agent) {
  const pane = await agentPane(project, agent);
  if (!pane) throw Object.assign(new Error('Ajan bir tmux panelinde çalışmıyor'), { code: 404 });
  return pane;
}

function boardOp(project, body) {
  const by = process.env.USER || 'kullanıcı';
  return B.updateBoard(project, (b) => {
    switch (body.op) {
      case 'phase': return B.addPhase(b, { title: body.title, note: body.note || '' });
      case 'phase-edit': { const p = B.findPhase(b, body.id); if (body.title) p.title = body.title; if (body.note != null) p.note = body.note; return p; }
      case 'task': return B.addTask(b, { phase: body.phase, title: body.title, desc: body.desc || '', deps: body.deps || [], by });
      case 'set': return B.setTask(b, body.id, body.changes || {}, by);
      case 'note': return B.addNote(b, body.id, body.text, by);
      case 'rm': return String(body.id).startsWith('F') ? B.removePhase(b, body.id) : B.removeTask(b, body.id);
      case 'auto': b.auto = Boolean(body.on); return { auto: b.auto };
      default: throw new Error(`bilinmeyen işlem: ${body.op}`);
    }
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  if (!authorized(req, url)) return json(res, 403, { error: 'forbidden' });
  const cookie = token && !isLoopback(req.socket.localAddress) ? { 'Set-Cookie': `amtoken=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` } : {};
  try {
    const q = (k) => url.searchParams.get(k);
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const body = await readFile(join(root, 'index.html'));
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...cookie }).end(body);
    }
    if (req.method === 'GET' && url.pathname === '/api/overview') return json(res, 200, await overview());
    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, await projectState(projectOf(q('project'))));
    if (req.method === 'GET' && url.pathname === '/api/pane') {
      return json(res, 200, { text: await capture(await paneOf(projectOf(q('project')), q('agent'))) });
    }
    if (req.method === 'POST') {
      if (req.headers['x-am'] !== '1') return json(res, 403, { error: 'missing header' });
      const body = await readBody(req);
      if (url.pathname === '/api/projects/new') {
        if (!String(body.name || '').trim()) return json(res, 400, { error: 'Proje adı boş' });
        const out = await cli('new', String(body.name).trim(), '--no-open', ...(body.dir ? ['--dir', String(body.dir)] : []));
        return json(res, 200, { ok: true, output: out, project: slug(body.name) });
      }
      if (url.pathname === '/api/projects/add') {
        const dir = String(body.dir || '').trim().replace(/^~(?=\/)/, homedir());
        if (!dir) return json(res, 400, { error: 'Klasör boş' });
        const out = [await cli('init', dir), await cli('up', dir, '--no-open')].join('\n');
        return json(res, 200, { ok: true, output: out });
      }
      const project = projectOf(body.project);
      if (url.pathname === '/api/up') {
        const repo = readJson(join(projectDir(project), 'project.json'))?.repo;
        if (!repo) return json(res, 404, { error: 'Projenin klasörü bilinmiyor; terminalde bir kez agent-miner up çalıştır' });
        return json(res, 200, { ok: true, output: await cli('up', repo, '--no-open') });
      }
      switch (url.pathname) {
        case '/api/send': {
          const text = String(body.text || '').trim();
          if (!text) return json(res, 400, { error: 'Boş prompt' });
          await sendText(await paneOf(project, body.agent), text);
          return json(res, 200, { ok: true });
        }
        case '/api/key':
          await sendKey(await paneOf(project, body.agent), body.key);
          return json(res, 200, { ok: true });
        case '/api/model':
          if (!MODELS.includes(body.model)) return json(res, 400, { error: 'Bilinmeyen model' });
          await sendText(await paneOf(project, body.agent), `/model ${body.model}`);
          return json(res, 200, { ok: true });
        case '/api/forget':
          await rm(join(projectDir(project), 'agents', safeName(body.agent)), { recursive: true, force: true });
          return json(res, 200, { ok: true });
        case '/api/board':
          return json(res, 200, { ok: true, result: boardOp(project, body) });
        case '/api/dispatch': {
          // Turn on auto mode and wake the planner so it starts handing out tasks.
          boardOp(project, { op: 'auto', on: true });
          const agents = await collectAgents(project);
          const planner = agents.find((a) => a.role === 'planner' && a.canSend) || agents.find((a) => a.name === 'planner' && a.canSend);
          if (!planner) return json(res, 404, { error: 'Çalışan bir planlayıcı (planner) yok' });
          await sendText(planner.pane, DISPATCH_PROMPT);
          return json(res, 200, { ok: true, planner: planner.name });
        }
      }
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, e.code === 404 ? 404 : 400, { error: String(e.message || e) });
  }
}

for (const h of hosts) {
  const server = createServer(handle);
  server.on('error', (e) => { console.error(`${h}:${port} açılamadı: ${e.message}`); process.exit(1); });
  server.listen(port, h, () => console.log(`agent-miner dashboard: http://${h}:${port}${isLoopback(h) ? '' : '/?token=…'}`));
}
