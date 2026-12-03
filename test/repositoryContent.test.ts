// Repository-content checks (task 6.4): licence, .kiro tracking, no copyrighted
// media, sample privacy, show-me notes and README. Reads the real repository.
import { describe, expect, it } from 'vitest';

const nodeImport = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const fs = (await nodeImport('node:fs')) as {
  readFileSync(p: string, enc: 'utf8'): string;
  existsSync(p: string): boolean;
  statSync(p: string): { isDirectory(): boolean };
  readdirSync(p: string): string[];
};
const cp = (await nodeImport('node:child_process')) as {
  spawnSync(
    cmd: string,
    args: string[],
    opts: { cwd: string; encoding: 'utf8' },
  ): { status: number | null; stdout: string; stderr: string; error?: Error };
};
const path = (await nodeImport('node:path')) as { join(...p: string[]): string };

const root = (globalThis as { process?: { cwd(): string } }).process!.cwd();
const abs = (rel: string): string => path.join(root, rel);
const read = (rel: string): string => fs.readFileSync(abs(rel), 'utf8');

function git(args: string[]): { status: number | null; stdout: string } {
  const r = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout };
}

const tracked = git(['ls-files']).stdout.split('\n').map((s) => s.trim()).filter(Boolean);
// A file that is staged for deletion is still listed by ls-files; ignore those.
const trackedExisting = tracked.filter((f) => fs.existsSync(abs(f)));
const AUDIO_VIDEO = /\.(mp3|wav|ogg|m4a|flac|aac|opus|mp4|webm|mov|mkv|avi|m4v)$/i;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(abs(dir))) {
    const rel = `${dir}/${name}`;
    if (fs.statSync(abs(rel)).isDirectory()) walk(rel, out);
    else out.push(rel);
  }
  return out;
}

describe('licence (Requirements 7.1, 7.2)', () => {
  it('LICENSE exists, is tracked and states MIT', () => {
    expect(fs.existsSync(abs('LICENSE'))).toBe(true);
    expect(tracked).toContain('LICENSE');
    const text = read('LICENSE');
    expect(text).toMatch(/^\s*MIT License/i);
    expect(text).toMatch(/Permission is hereby granted, free of charge/);
  });

  it('package.json declares the MIT licence', () => {
    expect(JSON.parse(read('package.json')).license).toBe('MIT');
  });
});

describe('.kiro is kept in the repository (Requirements 42.2, 42.5)', () => {
  it.each(['.kiro/specs', '.kiro/steering', '.kiro/hooks'])('%s exists', (dir) => {
    expect(fs.existsSync(abs(dir))).toBe(true);
    expect(fs.statSync(abs(dir)).isDirectory()).toBe(true);
  });

  it('.kiro/specs and .kiro/steering have tracked files', () => {
    expect(tracked.some((f) => f.startsWith('.kiro/specs/'))).toBe(true);
    expect(tracked.some((f) => f.startsWith('.kiro/steering/'))).toBe(true);
  });

  it('.kiro paths are not git-ignored (git check-ignore)', () => {
    for (const p of ['.kiro', '.kiro/specs', '.kiro/steering', '.kiro/hooks', '.kiro/hooks/x.json']) {
      // exit 1 means "not ignored"
      expect(git(['check-ignore', '-q', '--', p]).status, p).toBe(1);
    }
  });

  it('.gitignore has no entry that matches .kiro', () => {
    const entries = read('.gitignore')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'));
    for (const e of entries) {
      const bare = e.replace(/^\/+/, '').replace(/\/+$/, '');
      expect(bare, e).not.toBe('.kiro');
      expect(bare, e).not.toBe('.kiro/**');
      expect(bare, e).not.toBe('.*');
      expect(bare, e).not.toBe('.k*');
      expect(bare.startsWith('.kiro/'), e).toBe(false);
    }
  });
});

describe('owner clips stay private (Requirement 4.1, 4.2)', () => {
  it('clips/ is git-ignored', () => {
    expect(git(['check-ignore', '-q', '--', 'clips/a.mp4']).status).toBe(0);
    expect(git(['check-ignore', '-q', '--', 'clips/new-clip.mov']).status).toBe(0);
  });

  it('nothing under clips/ is tracked', () => {
    expect(tracked.filter((f) => f.startsWith('clips/'))).toEqual([]);
  });
});

describe('no copyrighted music or footage (Requirements 28.6, 41.1)', () => {
  const allowed = trackedExisting.filter((f) => AUDIO_VIDEO.test(f));

  it('the only tracked audio or video files are test-assets/songs/*.wav', () => {
    for (const f of allowed) expect(f, f).toMatch(/^test-assets\/songs\/[^/]+\.wav$/);
  });

  it('every tracked song is listed in the manifest and the generator is tracked', () => {
    const manifest = JSON.parse(read('test-assets/songs/manifest.json')) as {
      generator: string;
      songs: { file: string }[];
    };
    expect(manifest.generator).toBe('scripts/makeTestSongs.mjs');
    expect(tracked).toContain('scripts/makeTestSongs.mjs');
    const listed = manifest.songs.map((s) => `test-assets/songs/${s.file}`).sort();
    expect(allowed.slice().sort()).toEqual(listed);
  });

  it('no source or page file loads an audio or video file by name', () => {
    const files = [...walk('src'), 'index.html', 'export.html'].filter((f) => fs.existsSync(abs(f)));
    const offenders = files.filter((f) => /\.(mp3|wav|ogg|m4a|flac)\b/i.test(read(f)));
    expect(offenders).toEqual([]);
  });
});

describe('public/samples holds pose data only (Requirements 4.1, 4.2)', () => {
  const dir = 'public/samples';
  const files = fs.readdirSync(abs(dir));

  it('contains only .json files', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(f, f).toMatch(/\.json$/);
  });

  it('has no image, face or pixel data keys', () => {
    const bad = /image|face|pixel|base64|dataurl|blendshape|thumbnail|screenshot|audio/i; // videoWidth/videoHeight are plain numbers
    const found: string[] = [];
    const visit = (v: unknown, where: string): void => {
      if (Array.isArray(v)) {
        // Frames are large arrays of the same shape; checking a few is enough.
        v.slice(0, 50).forEach((x, i) => visit(x, `${where}[${i}]`));
      } else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          if (bad.test(k)) found.push(`${where}.${k}`);
          visit(x, `${where}.${k}`);
        }
      } else if (typeof v === 'string' && /^data:/i.test(v)) {
        found.push(`${where} (data URL)`);
      }
    };
    for (const f of files) visit(JSON.parse(read(`${dir}/${f}`)), f);
    expect(found).toEqual([]);
  });
});

describe('show-me notes (Requirement 11.1, 11.2)', () => {
  const showMe = '.kiro/specs/posecraft-mashup-video/show-me';

  it.each(['M1', 'M2', 'M3', 'M4'])('%s.md exists and is not empty', (m) => {
    expect(fs.existsSync(abs(`${showMe}/${m}.md`))).toBe(true);
    expect(read(`${showMe}/${m}.md`).trim().length).toBeGreaterThan(0);
  });

  // M5.md is written by task 6.5, so it is only checked once it exists.
  const m5 = fs.existsSync(abs(`${showMe}/M5.md`));
  if (!m5) console.warn('[repositoryContent] show-me/M5.md not written yet (task 6.5); M5 check skipped.');
  it.skipIf(!m5)('M5.md exists and is not empty', () => {
    expect(read(`${showMe}/M5.md`).trim().length).toBeGreaterThan(0);
  });
});

describe('README (Requirements 41.1, 42.2)', () => {
  const hasReadme = fs.existsSync(abs('README.md'));
  if (!hasReadme) {
    console.warn('[repositoryContent] README.md does not exist yet (task 6.2); README assertions skipped.');
  }

  it.skipIf(!hasReadme)('mentions the setup commands and Kiro', () => {
    const text = read('README.md');
    expect(text).toMatch(/npm install/);
    expect(text).toMatch(/npm run fetch-model/);
    expect(text).toMatch(/npm start/);
    expect(text).toMatch(/Kiro/);
  });
});
