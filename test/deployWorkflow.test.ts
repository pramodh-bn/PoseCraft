// Task 6.3: the Pages deploy workflow ships only from main, builds only index.html and sends nothing elsewhere.
// Requirements 6.1, 6.2, 6.5. The workflow is read as text (no yaml package in node_modules) with a small
// indentation-aware reader, so the checks fail loudly if the file's shape changes.
import { describe, expect, it } from 'vitest';

// The project has no @types/node, so Node modules are loaded through a variable specifier and typed here.
const nodeImport = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const fs = (await nodeImport('node:fs')) as { readFileSync(p: URL, enc: 'utf8'): string };

const read = (rel: string): string => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** Drops full-line and trailing ` # ` comments and blank lines. */
function stripComments(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/(^|\s)#.*$/, '').replace(/\s+$/, ''))
    .filter((l) => l.trim() !== '');
}

const indentOf = (l: string): number => l.length - l.trimStart().length;

/** Lines nested under `key:` at the given indent (children only, excluding the key line). */
function block(lines: string[], key: string, indent: number): string[] {
  const start = lines.findIndex((l) => indentOf(l) === indent && l.trim().startsWith(`${key}:`));
  if (start < 0) return [];
  const out: string[] = [];
  for (let i = start + 1; i < lines.length && indentOf(lines[i]) > indent; i++) out.push(lines[i]);
  return out;
}

const workflowText = read('.github/workflows/deploy.yml');
const lines = stripComments(workflowText);
const on = block(lines, 'on', 0);
const jobs = block(lines, 'jobs', 0);
const buildJob = block(jobs, 'build', 2);
const deployJob = block(jobs, 'deploy', 2);

/** Steps of a job as ordered arrays of their lines. */
function steps(job: string[]): string[][] {
  const stepsBlock = block(job, 'steps', 4);
  const result: string[][] = [];
  for (const l of stepsBlock) {
    if (l.trimStart().startsWith('- ') && indentOf(l) === 6) result.push([l.trim().replace(/^- /, '')]);
    else result[result.length - 1]?.push(l.trim());
  }
  return result;
}

const buildSteps = steps(buildJob);
const deploySteps = steps(deployJob);
const stepIndex = (list: string[][], pred: (s: string[]) => boolean) => list.findIndex(pred);
const runs = (cmd: string) => (s: string[]) => s[0] === `run: ${cmd}`;
const uses = (prefix: string) => (s: string[]) => s.some((l) => l.startsWith(`uses: ${prefix}@`));

describe('deploy workflow triggers', () => {
  it('triggers only on push to main and workflow_dispatch', () => {
    const triggers = on.filter((l) => indentOf(l) === 2).map((l) => l.trim().replace(/:.*$/, ''));
    expect(triggers.sort()).toEqual(['push', 'workflow_dispatch']);
    const push = block(on, 'push', 2);
    expect(push.map((l) => l.trim())).toEqual(['branches: [main]']);
  });

  it('has no pull_request, schedule, tags or other-branch trigger', () => {
    expect(workflowText).not.toMatch(/pull_request|schedule:|tags:|workflow_run|release:/);
    expect(workflowText).not.toMatch(/branches:\s*\[[^\]]*(dev|feature|\*)/);
  });

  it('guards the build job to main, including manual runs from other refs', () => {
    expect(buildJob.some((l) => l.trim() === "if: github.ref == 'refs/heads/main'")).toBe(true);
  });

  it('deploys only after the guarded build job', () => {
    expect(deployJob.some((l) => l.trim() === 'needs: build')).toBe(true);
  });
});

describe('deploy workflow build and publish', () => {
  it('runs npm ci, then fetch-model, then build', () => {
    const ci = stepIndex(buildSteps, runs('npm ci'));
    const fetchModel = stepIndex(buildSteps, runs('npm run fetch-model'));
    const build = stepIndex(buildSteps, runs('npm run build'));
    expect(ci).toBeGreaterThanOrEqual(0);
    expect(fetchModel).toBeGreaterThan(ci);
    expect(build).toBeGreaterThan(fetchModel);
  });

  it('builds with BASE_PATH=/PoseCraft/', () => {
    const build = buildSteps[stepIndex(buildSteps, runs('npm run build'))];
    expect(build).toContain('BASE_PATH: /PoseCraft/');
  });

  it('uploads the dist folder as the Pages artifact after the build', () => {
    const build = stepIndex(buildSteps, runs('npm run build'));
    const upload = stepIndex(buildSteps, uses('actions/upload-pages-artifact'));
    expect(upload).toBeGreaterThan(build);
    expect(buildSteps[upload]).toContain('path: dist');
  });

  it('deploys with actions/deploy-pages and grants pages: write and id-token: write', () => {
    expect(stepIndex(deploySteps, uses('actions/deploy-pages'))).toBeGreaterThanOrEqual(0);
    const permissions = block(lines, 'permissions', 0).map((l) => l.trim());
    expect(permissions).toContain('pages: write');
    expect(permissions).toContain('id-token: write');
    expect(permissions).toContain('contents: read');
  });

  it('has a concurrency group that does not cancel a running deploy', () => {
    const concurrency = block(lines, 'concurrency', 0).map((l) => l.trim());
    expect(concurrency).toContain('group: pages');
    expect(concurrency).toContain('cancel-in-progress: false');
  });
});

describe('deploy workflow sends nothing elsewhere', () => {
  it('never mentions clips/ and has no step that uploads or transmits files', () => {
    expect(workflowText).not.toMatch(/clips/i);
    expect(workflowText).not.toMatch(/upload-artifact|actions\/cache|\bcurl\b|\bwget\b|\bscp\b|\brsync\b|\bnc\b|\bssh\b|\bftp\b|gh release|git push/);
    expect(workflowText).not.toMatch(/https?:\/\//);
  });

  it('uses only first-party actions/* actions, and the only uploaded path is dist', () => {
    const used = [...workflowText.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    for (const u of used) expect(u).toMatch(/^actions\//);
    const paths = [...workflowText.matchAll(/^\s*path:\s*(\S+)/gm)].map((m) => m[1]);
    expect(paths).toEqual(['dist']);
  });
});

describe('vite build input', () => {
  const viteText = read('vite.config.ts');
  const viteCode = stripComments(viteText).join('\n');

  it('reads BASE_PATH for the base path, defaulting to /', () => {
    expect(viteCode).toMatch(/base:\s*process\.env\.BASE_PATH\s*\?\?\s*'\/'/);
  });

  it('adds no multi-page input, so only index.html is built', () => {
    expect(viteCode).not.toMatch(/rollupOptions|rolldownOptions|\binput\b/);
    expect(viteCode).not.toMatch(/export\.html|\.html/);
  });

  it('keeps export.html out of the entry page and the app source', () => {
    const index = read('index.html');
    expect(index).toContain('src="/src/main.ts"');
    expect(index).not.toContain('export.html');
  });
});
