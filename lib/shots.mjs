// Images an agent wants the user to see (screenshots, renders, charts). `agent-miner show`
// copies them under ~/.agent-miner/projects/<p>/shots/<id>/ with a meta.json; the
// dashboard lists them as a gallery. One show call = one group, browsed with ← →.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { projectDir, readJson, safeName, writeJson } from './state.mjs';

export const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const isImage = (f) => Object.hasOwn(IMAGE_TYPES, extname(f).toLowerCase());
export const shotsDir = (project) => join(projectDir(project), 'shots');

// files: image paths or folders (a folder adds its images, sorted by name).
export function addShot(project, agent, files, { title = '', task = '' } = {}) {
  const list = [];
  for (const f of files) {
    const p = resolve(f);
    if (!existsSync(p)) throw new Error(`Dosya yok: ${f}`);
    if (statSync(p).isDirectory()) {
      for (const n of readdirSync(p).sort()) if (isImage(n) && statSync(join(p, n)).isFile()) list.push(join(p, n));
    } else if (isImage(p)) list.push(p);
    else throw new Error(`Resim değil: ${f} (png, jpg, gif, webp, svg)`);
  }
  if (!list.length) throw new Error('Gösterilecek resim yok');
  const at = new Date();
  const id = `${at.toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${safeName(agent)}-${Math.random().toString(36).slice(2, 6)}`;
  const dir = join(shotsDir(project), id);
  mkdirSync(dir, { recursive: true });
  const names = [];
  list.forEach((src, i) => {
    let name = safeName(basename(src, extname(src)), 'resim') + extname(src).toLowerCase();
    if (names.includes(name)) name = `${i + 1}-${name}`;
    copyFileSync(src, join(dir, name));
    names.push(name);
  });
  const meta = { id, agent, title: String(title).slice(0, 200), task: String(task || '').slice(0, 20), at: at.toISOString(), files: names };
  writeJson(join(dir, 'meta.json'), meta);
  return meta;
}

export function listShots(project, limit = 100) {
  const dir = shotsDir(project);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().reverse().slice(0, limit)
    .map((id) => readJson(join(dir, id, 'meta.json')))
    .filter((m) => m && Array.isArray(m.files) && m.files.length);
}

// Path of one stored image, or null; names are checked against the group's meta.
export function shotFile(project, id, file) {
  if (!/^[\w.-]+$/.test(String(id)) || !/^[\w.-]+$/.test(String(file))) return null;
  const meta = readJson(join(shotsDir(project), id, 'meta.json'));
  if (!meta?.files?.includes(file)) return null;
  return join(shotsDir(project), id, file);
}
