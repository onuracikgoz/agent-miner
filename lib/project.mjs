// A project's agent setup lives in its repo: .claude/agent-miner.json
//   {
//     "project": "my-app",                       // name on the dashboard (default: repo folder)
//     "stage": "build",                          // "kickoff": new project, only the planner shaping the idea
//                                                // "onboard": existing project, only the planner studying it
//     "baseBranch": "main",                      // worktrees start from origin/<baseBranch>
//     "worktreesDir": "../my-app-worktrees",     // relative to the repo
//     "testCommand": "npm test",                 // what the tester runs; {branch} is replaced
//     "agents": [
//       { "name": "planner", "agent": "planner", "dir": "main" },
//       { "name": "dev1", "agent": "developer", "dir": "worktree", "permissionMode": "acceptEdits", "model": "sonnet" },
//       { "name": "tester", "agent": "tester", "dir": "main", "addDirs": ["../my-app-testbed"] }
//     ],
//     "allow": [], "deny": []                    // extra permission rules for the agents only
//   }
// "agent" is the file name in .claude/agents/; "dir" is main (the repo), worktree
// (a git worktree per agent) or a path relative to the repo.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { projectDir, readJson, safeName, writeJson } from './state.mjs';
import { mkdirSync } from 'node:fs';

export const CONFIG_PATH = join('.claude', 'agent-miner.json');

export function gitRoot(dir) {
  try {
    // The main checkout, even when called from inside a worktree.
    const common = execFileSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return dirname(common);
  } catch {
    return null;
  }
}

export function loadProject(dir = process.cwd()) {
  const repo = gitRoot(resolve(dir));
  if (!repo) throw new Error(`Git reposu değil: ${dir}`);
  const file = join(repo, CONFIG_PATH);
  if (!existsSync(file)) throw new Error(`${file} yok. Önce: agent-miner init ${repo}`);
  const cfg = readJson(file);
  if (!cfg) throw new Error(`${file} okunamadı (geçersiz JSON?)`);
  const name = safeName(cfg.project || basename(repo));
  const rel = (p) => (p.startsWith('~/') ? join(homedir(), p.slice(2)) : isAbsolute(p) ? p : resolve(repo, p));
  return {
    name,
    repo,
    baseBranch: cfg.baseBranch || 'main',
    stage: cfg.stage || 'build',
    worktreesDir: rel(cfg.worktreesDir || `../${basename(repo)}-worktrees`),
    testCommand: cfg.testCommand || null,
    allow: cfg.allow || [],
    deny: cfg.deny || [],
    agents: (cfg.agents || []).map((a) => ({
      name: safeName(a.name),
      agent: a.agent || a.name,
      dir: a.dir || 'main',
      permissionMode: a.permissionMode || 'default',
      model: a.model || null,
      addDirs: (a.addDirs || []).map(rel),
    })),
    rel,
  };
}

// Remembered so the dashboard knows each project's repo and settings.
export function rememberProject(p) {
  mkdirSync(projectDir(p.name), { recursive: true });
  writeJson(join(projectDir(p.name), 'project.json'), {
    name: p.name, repo: p.repo, stage: p.stage, baseBranch: p.baseBranch, testCommand: p.testCommand, config: join(p.repo, CONFIG_PATH),
    agents: p.agents.map((a) => ({ name: a.name, agent: a.agent, model: a.model })), updatedAt: new Date().toISOString(),
  });
}

// Project name for CLI calls: --project, then the agent's env, then the repo we are in.
export function resolveProjectName(flag) {
  if (flag) return safeName(flag);
  if (process.env.AGENT_MINER_PROJECT) return safeName(process.env.AGENT_MINER_PROJECT);
  try {
    return loadProject(process.cwd()).name;
  } catch {
    const repo = gitRoot(process.cwd());
    if (repo) return safeName(basename(repo));
    throw new Error('Hangi proje? --project <ad> ver ya da bir proje klasöründe çalıştır');
  }
}
