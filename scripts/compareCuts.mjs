// Cut comparison helper: `npm run compare-cuts -- <poseA.json> <poseB.json> [--ratio N]`
// (stage M1, Requirements 22.1, 22.2; task 2.35).
//
// Takes two sample-format pose files (the ones `npm run export-samples` writes) and runs
// the same steps as the page: smoothing and gap filling, motion tempo estimate, Working_BPM
// selection, time scaling, then the Current_Cut and the Beat_Aware_Cut (and the
// Bar_Boundary_Cut when the selection fell back to scale 1). It prints the
// Transition_Settings, Pose_Terms, Beat_Phase_Term and the distance to the nearest beat in
// a Markdown form that can be pasted into show-me/M1.md.
//
// No BPM is built in: every tempo comes from the motion estimate. Everything is local.
// The TypeScript sources are loaded through Vite's module loader, so the script uses
// exactly the code the page runs.
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function usage() {
  console.error('Usage: npm run compare-cuts -- <poseA.json> <poseB.json> [--ratio N]');
  console.error('  --ratio N  override BEAT_WEIGHT_RATIO (for tuning in task 2.36)');
  process.exit(2);
}

const args = process.argv.slice(2);
let ratio;
const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--ratio') {
    ratio = Number(args[++i]);
    if (!Number.isFinite(ratio) || ratio < 0) usage();
  } else files.push(args[i]);
}
if (files.length !== 2) usage();

const server = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});

const f2 = (v) => (Number.isFinite(v) ? v.toFixed(3) : 'n/a');
const ms = (v) => (Number.isFinite(v) ? `${v.toFixed(0)} ms` : 'n/a');
const cutText = (c) =>
  c ? `Transition_Start ${c.transitionStart}, Transition_Length ${c.transitionLength}, B_Start ${c.bStart}` : 'none';

try {
  const load = (p) => server.ssrLoadModule(p);
  const { parseSampleClip } = await load('/src/extract/sampleClip.ts');
  const { fillGaps, smoothClip } = await load('/src/extract/smoothing.ts');
  const { estimateMotionTempo } = await load('/src/extract/motionTempo.ts');
  const { resolveClipTempo } = await load('/src/tempo/tempoSource.ts');
  const { selectWorkingBpm } = await load('/src/tempo/workingBpm.ts');
  const { scaleClip, toOutputFrames } = await load('/src/blend/timeScale.ts');
  const beat = await load('/src/extract/beatPhase.ts');
  const { poseTerms } = await load('/src/extract/cutPointSearch.ts');

  const FPS = 30;

  async function loadClip(path) {
    const { raw } = parseSampleClip(readFileSync(path, 'utf8'), basename(path));
    const { filled } = fillGaps(smoothClip(raw.frames));
    const clip = { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
    const motion = await estimateMotionTempo(clip);
    const ct = { motion, audio: null, manualBpm: null, chosenSource: 'auto', octaveExponent: 0, beatOffsetMs: 0 };
    const view = resolveClipTempo(ct, false, { durationSeconds: (clip.frames.length - 1) / FPS });
    return { name: basename(path), clip, motion, view };
  }

  const A = await loadClip(files[0]);
  const B = await loadClip(files[1]);
  const w = selectWorkingBpm(A.view, B.view, null);
  const clipA = scaleClip(A.clip, w.scaleA);
  const clipB = scaleClip(B.clip, w.scaleB);

  const active = A.view.source !== 'none' && B.view.source !== 'none' && w.bpm !== null;
  const beatsA = active ? { beatFrames: toOutputFrames(A.view.beatTimes, w.scaleA) } : null;
  const beatsB = active ? { beatFrames: toOutputFrames(B.view.beatTimes, w.scaleB) } : null;
  const intervalFrames = active ? beat.beatIntervalFrames(w.bpm) : 0;
  const res = beat.findBeatAwareCut(clipA, clipB, {
    beatsA,
    beatsB,
    intervalFrames,
    beatAware: true,
    ...(ratio !== undefined ? { weightRatio: ratio } : {}),
  });

  const out = [];
  const p = (s = '') => out.push(s);

  p(`### Cut comparison: ${A.name} + ${B.name}`);
  p();
  p('**Tempo**');
  p();
  p('| Clip | Frames | Source | Clip_BPM | Confidence |');
  p('| --- | --- | --- | --- | --- |');
  for (const [id, c] of [['A', A], ['B', B]]) {
    p(`| ${id} (${c.name}) | ${c.clip.frames.length} | ${c.view.source} | ${c.view.clipBpm === null ? 'n/a' : c.view.clipBpm.toFixed(1)} | ${c.view.confidence === null ? 'n/a' : c.view.confidence.toFixed(2)} |`);
  }
  p();
  p(`- Working_BPM: ${w.bpm === null ? 'none' : w.bpm.toFixed(1)} (origin ${w.origin}${w.derivedFrom ? `, from ${w.derivedFrom}` : ''})`);
  p(`- Speed_Scale: A ${w.scaleA.toFixed(3)}, B ${w.scaleB.toFixed(3)}`);
  if (w.warning) {
    p(`- Out-of-range fallback: computed scales A ${f2(w.computedScaleA)}, B ${f2(w.computedScaleB)} are outside 0.85 to 1.15, so both Clips stay at scale 1`);
  }
  p(`- Beat term active: ${res.beatTermActive ? 'yes' : 'no (a Clip has no Tempo_Source; only the Current_Cut exists)'}`);
  if (res.beatTermActive) {
    p(`- BEAT_WEIGHT_RATIO ${ratio ?? beat.BEAT_WEIGHT_RATIO}${ratio !== undefined ? ' (override)' : ''}, BEAT_WEIGHT ${f2(res.weight)}`);
    p(`- Beat interval: ${intervalFrames.toFixed(2)} frames (${((intervalFrames * 1000) / FPS).toFixed(0)} ms)`);
  }
  p();

  const rows = [['Current_Cut', res.currentCut, res.currentReport]];
  if (res.beatTermActive) rows.push(['Beat_Aware_Cut', res.beatAwareCut, res.beatAwareReport]);

  // Bar_Boundary_Cut: offered when the selection fell back (scale 1 for both Clips).
  let bar = null;
  if (w.offerBarBoundaryCut && active) {
    bar = beat.findBarBoundaryCut(clipA, clipB, beatsA, beatsB, res.currentCut);
    let report = null;
    if (bar.found && bar.cut) {
      const phaseA = beat.phaseArray(clipA.frames.length, beatsA.beatFrames, intervalFrames);
      const phaseB = beat.phaseArray(clipB.frames.length, beatsB.beatFrames, intervalFrames);
      const near = (frame, beats) => {
        let best = Infinity;
        for (const b of beats) best = Math.min(best, Math.abs(frame - b));
        return (best * 1000) / FPS;
      };
      report = {
        poseTerms: poseTerms(clipA, clipB, bar.cut.transitionStart, bar.cut.bStart),
        beatPhaseTerm: beat.beatPhaseTerm(phaseA, phaseB, res.weight, bar.cut.transitionStart, bar.cut.bStart),
        nearestBeatMsA: near(bar.cut.transitionStart, beatsA.beatFrames),
        nearestBeatMsB: near(bar.cut.bStart, beatsB.beatFrames),
      };
    }
    rows.push(['Bar_Boundary_Cut', bar.found ? bar.cut : null, report]);
  }

  p('| Cut | Transition_Settings | Pose_Terms | Beat_Phase_Term | Nearest beat A | Nearest beat B |');
  p('| --- | --- | --- | --- | --- | --- |');
  for (const [label, cut, r] of rows) {
    if (!cut) {
      p(`| ${label} | none | n/a | n/a | n/a | n/a |`);
    } else if (!r) {
      p(`| ${label} | ${cutText(cut)} | n/a | n/a | n/a | n/a |`);
    } else {
      p(`| ${label} | ${cutText(cut)} | ${f2(r.poseTerms)} | ${f2(r.beatPhaseTerm)} | ${ms(r.nearestBeatMsA)} | ${ms(r.nearestBeatMsB)} |`);
    }
  }
  p();
  if (res.beatTermActive) {
    const same =
      res.currentCut && res.beatAwareCut &&
      res.currentCut.transitionStart === res.beatAwareCut.transitionStart &&
      res.currentCut.transitionLength === res.beatAwareCut.transitionLength &&
      res.currentCut.bStart === res.beatAwareCut.bStart;
    p(`- Beat_Aware_Cut ${same ? 'equals' : 'differs from'} the Current_Cut`);
    if (res.message) p(`- Message: ${res.message}`);
  }
  if (bar && bar.message) p(`- Bar boundary: ${bar.message}`);
  if (!res.currentCut) p('- No valid transition exists for this pair');
  console.log(out.join('\n'));
} finally {
  await server.close();
}
