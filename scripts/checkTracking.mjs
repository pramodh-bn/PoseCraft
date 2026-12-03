// Tracking-rule check: `npm run check-tracking` (Requirement 42.3 to 42.6).
// Asserts that the owner's clips are ignored, that everything else we care about
// is not ignored, and that no file under clips/ is tracked.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function git(args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.error) throw r.error;
  return r;
}

// `git check-ignore -v` exits 0 when the path matches a rule. A matching
// negation rule (pattern starting with "!") means the path is NOT ignored.
// Works for paths that do not exist yet.
function isIgnored(path) {
  const r = git(['check-ignore', '-v', '--', path]);
  if (r.status === 1) return false;
  if (r.status !== 0) {
    throw new Error(`git check-ignore failed for ${path}: ${r.stderr.trim()}`);
  }
  // Output format: <source>:<line>:<pattern>\t<path>
  const pattern = r.stdout.split('\t')[0].split(':').slice(2).join(':');
  return !pattern.startsWith('!');
}

const failures = [];

// 42.3: clips/ and a file inside clips/ are ignored. The .gitignore rule is the
// directory-only pattern `clips/`, which git matches against a bare `clips` only
// when the directory exists on disk. Use the trailing-slash form and a fixed file
// path inside it so the answer is the same in a fresh worktree without clips/.
for (const p of ['clips/', 'clips/example.mp4']) {
  if (isIgnored(p)) console.log(`ok   ignored      ${p}`);
  else failures.push(`${p} should be ignored but is not`);
}

// 42.4: these paths are not ignored.
const tracked = [
  '.kiro',
  '.kiro/specs/posecraft-mashup-video/requirements.md',
  'PRODUCT-BRIEF.md',
  'KICKOFF.md',
  'notebooks',
  'public/samples/a.json',
  'README.md',
  '.github/workflows/deploy.yml',
];
for (const p of tracked) {
  if (!isIgnored(p)) console.log(`ok   not ignored  ${p}`);
  else failures.push(`${p} should not be ignored but is`);
}

// 42.5: no tracked file under clips/.
const ls = git(['ls-files', 'clips']);
if (ls.status !== 0) {
  failures.push(`git ls-files clips failed: ${ls.stderr.trim()}`);
} else if (ls.stdout.trim() !== '') {
  failures.push(`files under clips/ are tracked:\n${ls.stdout.trim()}`);
} else {
  console.log('ok   no tracked files under clips/');
}

if (failures.length > 0) {
  console.error('\nTracking check FAILED:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\nTracking check passed.');
