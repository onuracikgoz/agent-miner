// A project's task board: phases and the tasks under them, in one JSON file
// (projects/<project>/board.json). The dashboard and the agents (`agent-miner board`)
// both change it, so every change takes a short lock and writes atomically.
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { projectDir, readJson, writeJson } from './state.mjs';

const boardFile = (project) => join(projectDir(project), 'board.json');

export const STATUSES = {
  todo: 'Yapılacak',
  doing: 'Yapılıyor',
  testing: 'Testte',
  failed: 'Testten kaldı',
  passed: 'Test geçti, merge bekliyor',
  merged: 'Bitti',
  blocked: 'Takıldı',
};
// A task whose dependencies are in one of these can start.
const DEP_OK = new Set(['passed', 'merged']);

export function emptyBoard() {
  // auto: the planner hands out tasks on its own. When false it only answers you.
  return { auto: false, nextPhase: 1, nextTask: 1, phases: [], tasks: [] };
}

export function loadBoard(project) {
  const b = readJson(boardFile(project), null) || emptyBoard();
  b.phases ||= [];
  b.tasks ||= [];
  return b;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Runs fn(board) under the lock and saves what it returns (or the mutated board).
export function updateBoard(project, fn) {
  const dir = projectDir(project);
  const LOCK = join(dir, 'board.lock');
  mkdirSync(dir, { recursive: true });
  for (let i = 0; ; i++) {
    try {
      mkdirSync(LOCK);
      break;
    } catch {
      try {
        if (Date.now() - statSync(LOCK).mtimeMs > 10_000) rmSync(LOCK, { recursive: true, force: true });
      } catch {}
      if (i > 200) throw new Error('board.json kilitli kaldı');
      sleepSync(25);
    }
  }
  try {
    const board = loadBoard(project);
    const result = fn(board);
    writeJson(boardFile(project), board);
    return result;
  } finally {
    rmSync(LOCK, { recursive: true, force: true });
  }
}

const now = () => new Date().toISOString();

export function findPhase(board, id) {
  const p = board.phases.find((x) => x.id.toLowerCase() === String(id).toLowerCase());
  if (!p) throw new Error(`Faz yok: ${id}`);
  return p;
}

export function findTask(board, id) {
  const t = board.tasks.find((x) => x.id.toLowerCase() === String(id).toLowerCase());
  if (!t) throw new Error(`Görev yok: ${id}`);
  return t;
}

export function addPhase(board, { title, note = '' }) {
  if (!title?.trim()) throw new Error('Faz adı boş');
  const phase = { id: `F${board.nextPhase++}`, title: title.trim(), note, createdAt: now() };
  board.phases.push(phase);
  return phase;
}

export function addTask(board, { phase, title, desc = '', deps = [], by = null }) {
  const p = findPhase(board, phase);
  if (!title?.trim()) throw new Error('Görev adı boş');
  for (const d of deps) findTask(board, d);
  const task = {
    id: `T${board.nextTask++}`, phase: p.id, title: title.trim(), desc, deps, status: 'todo',
    assignee: null, branch: null, test: null, notes: [], createdBy: by, createdAt: now(), updatedAt: now(),
  };
  board.tasks.push(task);
  return task;
}

const FIELDS = ['status', 'assignee', 'branch', 'title', 'desc', 'phase', 'deps', 'test'];

export function setTask(board, id, changes, by = null) {
  const t = findTask(board, id);
  const before = t.status;
  for (const [k, v] of Object.entries(changes)) {
    if (!FIELDS.includes(k)) throw new Error(`Bilinmeyen alan: ${k} (${FIELDS.join(', ')})`);
    if (k === 'status' && !STATUSES[v]) throw new Error(`Bilinmeyen durum: ${v} (${Object.keys(STATUSES).join(', ')})`);
    if (k === 'phase') findPhase(board, v);
    if (k === 'deps') {
      const list = Array.isArray(v) ? v : String(v).split(',').map((s) => s.trim()).filter(Boolean);
      list.forEach((d) => findTask(board, d));
      t.deps = list;
      continue;
    }
    t[k] = v === '' || v === '-' ? null : v;
  }
  if (changes.status && changes.status !== before) {
    t.notes.push({ at: now(), by, text: `Durum: ${STATUSES[changes.status]}` });
  }
  t.updatedAt = now();
  return t;
}

export function addNote(board, id, text, by = null) {
  const t = findTask(board, id);
  t.notes.push({ at: now(), by, text: String(text) });
  if (t.notes.length > 50) t.notes = t.notes.slice(-50);
  t.updatedAt = now();
  return t;
}

export function removeTask(board, id) {
  const t = findTask(board, id);
  board.tasks = board.tasks.filter((x) => x !== t);
  for (const x of board.tasks) x.deps = (x.deps || []).filter((d) => d !== t.id);
  return t;
}

export function removePhase(board, id) {
  const p = findPhase(board, id);
  if (board.tasks.some((t) => t.phase === p.id)) throw new Error('Fazda görev var, önce görevleri sil ya da taşı');
  board.phases = board.phases.filter((x) => x !== p);
  return p;
}

// The next task that can start: phases in order, tasks in order, deps done.
export function nextTask(board) {
  const order = new Map(board.phases.map((p, i) => [p.id, i]));
  const byId = new Map(board.tasks.map((t) => [t.id, t]));
  return [...board.tasks]
    .filter((t) => t.status === 'todo' && (t.deps || []).every((d) => DEP_OK.has(byId.get(d)?.status)))
    .sort((a, b) => (order.get(a.phase) ?? 99) - (order.get(b.phase) ?? 99) || Number(a.id.slice(1)) - Number(b.id.slice(1)))[0] || null;
}
