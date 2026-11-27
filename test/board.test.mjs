import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.AGENT_MINER_HOME = mkdtempSync(join(tmpdir(), 'am-'));
const B = await import('../lib/board.mjs');

test('phases and tasks get ids in order', () => {
  B.updateBoard('p', (b) => {
    B.addPhase(b, { title: 'One' });
    B.addTask(b, { phase: 'F1', title: 'a' });
    B.addTask(b, { phase: 'f1', title: 'b', deps: ['T1'] });
  });
  const b = B.loadBoard('p');
  assert.deepEqual(b.phases.map((p) => p.id), ['F1']);
  assert.deepEqual(b.tasks.map((t) => [t.id, t.status]), [['T1', 'todo'], ['T2', 'todo']]);
});

test('next respects dependencies and phase order', () => {
  B.updateBoard('q', (b) => {
    B.addPhase(b, { title: 'First' });
    B.addPhase(b, { title: 'Second' });
    B.addTask(b, { phase: 'F2', title: 'later' });
    B.addTask(b, { phase: 'F1', title: 'base' });
    B.addTask(b, { phase: 'F1', title: 'needs base', deps: ['T2'] });
  });
  assert.equal(B.nextTask(B.loadBoard('q')).id, 'T2');
  B.updateBoard('q', (b) => B.setTask(b, 'T2', { status: 'doing' }));
  assert.equal(B.nextTask(B.loadBoard('q')).id, 'T1', 'T3 waits for T2, so the next phase is used');
  B.updateBoard('q', (b) => B.setTask(b, 'T2', { status: 'passed' }));
  assert.equal(B.nextTask(B.loadBoard('q')).id, 'T3');
});

test('set validates and records status changes once', () => {
  B.updateBoard('r', (b) => { B.addPhase(b, { title: 'x' }); B.addTask(b, { phase: 'F1', title: 't' }); });
  assert.throws(() => B.updateBoard('r', (b) => B.setTask(b, 'T1', { status: 'nope' })), /Bilinmeyen durum/);
  assert.throws(() => B.updateBoard('r', (b) => B.setTask(b, 'T1', { color: 'red' })), /Bilinmeyen alan/);
  B.updateBoard('r', (b) => B.setTask(b, 'T1', { status: 'doing', assignee: 'dev1' }, 'planner'));
  B.updateBoard('r', (b) => B.setTask(b, 'T1', { branch: 'agent/T1-x' }));
  const t = B.loadBoard('r').tasks[0];
  assert.equal(t.assignee, 'dev1');
  assert.equal(t.notes.length, 1);
  B.updateBoard('r', (b) => B.setTask(b, 'T1', { assignee: '-' }));
  assert.equal(B.loadBoard('r').tasks[0].assignee, null);
});

test('a phase with tasks cannot be removed; removing a task clears deps', () => {
  B.updateBoard('s', (b) => { B.addPhase(b, { title: 'x' }); B.addTask(b, { phase: 'F1', title: 'a' }); B.addTask(b, { phase: 'F1', title: 'b', deps: ['T1'] }); });
  assert.throws(() => B.updateBoard('s', (b) => B.removePhase(b, 'F1')), /görev var/);
  B.updateBoard('s', (b) => B.removeTask(b, 'T1'));
  assert.deepEqual(B.loadBoard('s').tasks[0].deps, []);
});
