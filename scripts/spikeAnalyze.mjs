// THROWAWAY spike analysis (branch spike/rtmw). Usage: node scripts/spikeAnalyze.mjs b|a
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2] ?? 'b';
const load = (p) => { const f = path.join(root, 'spike-cache', `${name}-${p}.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const mpCpu = load('mp-cpu'), mpGpu = load('mp-gpu'), rw = load('rtmw-webgpu'), rwWasm = load('rtmw-wasm');
const W = mpCpu.w, H = mpCpu.h;
const N = Math.min(mpCpu.frames.length, rw.frames.length);

const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
const q = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const f1 = (x) => Number.isFinite(x) ? Math.round(x * 10) / 10 : null;
const f3 = (x) => Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mp = (t, i) => { const f = mpCpu.frames[t]; return f ? [f[i][0] * W, f[i][1] * H, f[i][2]] : null; };
const rt = (t, i) => rw.frames[t] ? rw.frames[t][i] : null;

// [name, mediapipe index, rtmw index]
const SHARED = [
  ['nose', 0, 0], ['lShoulder', 11, 5], ['rShoulder', 12, 6], ['lElbow', 13, 7], ['rElbow', 14, 8],
  ['lWrist', 15, 9], ['rWrist', 16, 10], ['lHip', 23, 11], ['rHip', 24, 12], ['lKnee', 25, 13], ['rKnee', 26, 14],
  ['lAnkle', 27, 15], ['rAnkle', 28, 16], ['lHeel', 29, 19], ['rHeel', 30, 22], ['lToe', 31, 17], ['rToe', 32, 20],
];
// left/right pairs (mp index L, R, rtmw index L, R)
const PAIRS = [[11, 12, 5, 6], [13, 14, 7, 8], [15, 16, 9, 10], [23, 24, 11, 12], [25, 26, 13, 14], [27, 28, 15, 16]];
const WIN = { turn: [81, 117], run: [132, 216], all: [0, N - 1] };
const inWin = (t, w) => t >= WIN[w][0] && t <= WIN[w][1];

const out = { clip: name, frames: N, size: [W, H] };

// ---- timing
const stat = (a) => ({ mean: f1(mean(a)), median: f1(q(a, 0.5)), p95: f1(q(a, 0.95)), n: a.length });
const warm = (a) => a.slice(1);
out.timing = {
  mpCpu: { detectMs: stat(warm(mpCpu.detectMs)), seekMs: f1(mpCpu.seekMs), wallS: f1(mpCpu.wallMs / 1000), frames: mpCpu.frames.length },
  mpGpu: mpGpu ? { detectMs: stat(warm(mpGpu.detectMs)), wallS: f1(mpGpu.wallMs / 1000) } : null,
  rtmwWebgpu: { runMs: stat(warm(rw.runMs)), preMs: stat(warm(rw.preMs)), postMs: stat(warm(rw.postMs)), firstRunMs: f1(rw.runMs[0]), sessionLoadMs: f1(rw.loadMs), wallS: f1(rw.wallMs / 1000), seekMs: f1(rw.seekMs), frames: rw.frames.length },
  rtmwWasm: rwWasm ? { runMs: stat(warm(rwWasm.runMs)), preMs: stat(warm(rwWasm.preMs)), sessionLoadMs: f1(rwWasm.loadMs), frames: rwWasm.frames.length } : null,
};

// ---- body agreement
const body = {};
for (const w of ['all', 'turn', 'run']) {
  const d = [], dn = [], dm = [], byJoint = {};
  for (let t = WIN[w][0]; t <= Math.min(WIN[w][1], N - 1); t++) {
    if (!mpCpu.frames[t] || !rw.frames[t]) continue;
    const torso = (() => { const a = mp(t, 11), b = mp(t, 12), c = mp(t, 23), e = mp(t, 24); return dist([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [(c[0] + e[0]) / 2, (c[1] + e[1]) / 2]); })();
    for (const [nm, mi, ri] of SHARED) {
      const a = mp(t, mi), b = rt(t, ri);
      const dd = dist(a, b);
      d.push(dd); dn.push(dd / torso);
      if (b[2] > 0.3) dm.push(dd);
      (byJoint[nm] ??= []).push(dd);
    }
  }
  body[w] = { meanPx: f1(mean(d)), medianPx: f1(q(d, 0.5)), p95Px: f1(q(d, 0.95)), meanTorsoFrac: f3(mean(dn)), meanPxWhereRtmwConf03: f1(mean(dm)), byJointMeanPx: Object.fromEntries(Object.entries(byJoint).map(([k, v]) => [k, f1(mean(v))])) };
}
out.bodyAgreement = body;

// ---- confidence (score scale is raw SimCC peak mean, see report)
const conf = (idx, w) => {
  const s = [];
  for (let t = WIN[w][0]; t <= Math.min(WIN[w][1], N - 1); t++) if (rw.frames[t]) for (const i of idx) s.push(rw.frames[t][i][2]);
  return s;
};
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const GROUPS = { body: range(0, 16), toes: [17, 18, 20, 21], heels: [19, 22], leftHand: range(91, 111), rightHand: range(112, 132), fingertips: [95, 99, 103, 107, 111, 116, 120, 124, 128, 132], face: range(23, 90) };
out.confidence = {};
for (const w of ['all', 'turn', 'run']) {
  out.confidence[w] = {};
  for (const [g, idx] of Object.entries(GROUPS)) {
    const s = conf(idx, w);
    out.confidence[w][g] = { mean: f3(mean(s)), share03: f3(s.filter((x) => x > 0.3).length / s.length), share2: f3(s.filter((x) => x > 2).length / s.length), share4: f3(s.filter((x) => x > 4).length / s.length), p10: f3(q(s, 0.1)) };
  }
}
out.mpVisibility = {};
for (const w of ['all', 'turn', 'run']) {
  const s = [];
  for (let t = WIN[w][0]; t <= Math.min(WIN[w][1], N - 1); t++) if (mpCpu.frames[t]) for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]) s.push(mpCpu.frames[t][i][2]);
  out.mpVisibility[w] = { mean: f3(mean(s)), share03: f3(s.filter((x) => x > 0.3).length / s.length) };
}
out.missingFrames = { mediapipe: mpCpu.frames.filter((f) => !f).length, rtmwBox: rw.frames.filter((f) => !f).length };

// ---- finger plausibility (hand layout: 0 wrist, thumb 1-4, index 5-8, middle 9-12, ring 13-16, pinky 17-20)
const BONES = []; for (let f = 0; f < 5; f++) { const b = 1 + f * 4; BONES.push([0, b], [b, b + 1], [b + 1, b + 2], [b + 2, b + 3]); }
function handStats(base, bodyWristIdx, bodyElbowIdx, w) {
  const bl = BONES.map(() => []), span = [], wristOff = [], tipJit = [], handConf = [];
  let prev = null;
  for (let t = WIN[w][0]; t <= Math.min(WIN[w][1], N - 1); t++) {
    const f = rw.frames[t]; if (!f) { prev = null; continue; }
    const h = f.slice(base, base + 21);
    const ref = dist(f[bodyElbowIdx], f[bodyWristIdx]); if (ref < 1) { prev = null; continue; } // forearm length
    BONES.forEach(([a, b], k) => bl[k].push(dist(h[a], h[b]) / ref));
    span.push(Math.max(...h.map((p) => dist(p, h[0]))) / ref);
    wristOff.push(dist(h[0], f[bodyWristIdx]));
    handConf.push(mean(h.map((p) => p[2])));
    if (prev) {
      // fingertip motion relative to the wrist, in hand-size units
      const tips = [4, 8, 12, 16, 20];
      tipJit.push(mean(tips.map((i) => dist([h[i][0] - h[0][0], h[i][1] - h[0][1]], [prev[i][0] - prev[0][0], prev[i][1] - prev[0][1]]))) / ref);
    }
    prev = h;
  }
  const cv = bl.map((a) => { const m = mean(a), sd = Math.sqrt(mean(a.map((x) => (x - m) ** 2))); return sd / m; });
  return { frames: span.length, meanBoneLengthCV: f3(mean(cv)), maxBoneLengthCV: f3(Math.max(...cv)), spanMean: f3(mean(span)), spanP95: f3(q(span, 0.95)), spanMax: f3(Math.max(...span)), wristOffsetPx: f1(mean(wristOff)), fingertipRelMotionPerFrame: f3(mean(tipJit)), meanHandConf: f3(mean(handConf)) };
}
out.fingers = {};
for (const w of ['all', 'turn', 'run']) out.fingers[w] = { left: handStats(91, 9, 7, w), right: handStats(112, 10, 8, w) };

// ---- speed (px per frame, shared joints)
const speed = (get, idxs, w) => {
  const v = [], j = [];
  for (let t = Math.max(1, WIN[w][0]); t <= Math.min(WIN[w][1], N - 1); t++) {
    for (const i of idxs) {
      const a = get(t, i), b = get(t - 1, i);
      if (!a || !b) continue;
      v.push(dist(a, b));
      if (t >= 2) { const c = get(t - 2, i); if (c) j.push(Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1])); }
    }
  }
  return { meanPx: f1(mean(v)), p95Px: f1(q(v, 0.95)), maxPx: f1(Math.max(...v)), jerkMeanPx: f1(mean(j)), jerkP95Px: f1(q(j, 0.95)) };
};
out.speed = {};
for (const w of ['all', 'turn', 'run']) {
  out.speed[w] = { mediapipe: speed(mp, SHARED.map((s) => s[1]), w), rtmw: speed((t, i) => rt(t, i), SHARED.map((s) => s[2]), w) };
  // note: the index sets differ, so rtmw uses its own indices
}
// fix: rtmw speed must use rtmw indices; done above. Toe speed/jitter separately for RTMW toes vs MP foot index
out.toeJerk = {};
for (const w of ['all', 'turn', 'run']) out.toeJerk[w] = { mpFootIndex: speed(mp, [31, 32], w), rtmwBigToe: speed((t, i) => rt(t, i), [17, 20], w) };

// ---- left/right swaps
let K = 0.6;
function swapped(a0, a1, ia, ib, get) {
  // a0 earlier, a1 later frames; pairs of (L index, R index)
  let straight = 0, cross = 0;
  for (const [l, r] of ia) {
    const L1 = get(a1, l), R1 = get(a1, r), L0 = get(a0, l), R0 = get(a0, r);
    if (!L1 || !R1 || !L0 || !R0) return null;
    straight += dist(L1, L0) + dist(R1, R0);
    cross += dist(L1, R0) + dist(R1, L0);
  }
  return cross < K * straight;
}
const mpPairs = PAIRS.map((p) => [p[0], p[1]]), rtPairs = PAIRS.map((p) => [p[2], p[3]]);
out.swaps = {};
for (const [label, kk] of [['strict0.6', 0.6], ['loose1.0', 1.0]]) {
K = kk;
out.swaps[label] = {};
for (const w of ['all', 'turn', 'run']) {
  let mpTemporal = [], rtTemporal = [], cross = [];
  for (let t = Math.max(1, WIN[w][0]); t <= Math.min(WIN[w][1], N - 1); t++) {
    if (swapped(t - 1, t, mpPairs, null, mp)) mpTemporal.push(t);
    if (swapped(t - 1, t, rtPairs, null, (tt, i) => rt(tt, i))) rtTemporal.push(t);
    // RTMW vs MediaPipe labelling at the same frame
    if (mpCpu.frames[t] && rw.frames[t]) {
      let s = 0, c = 0;
      for (const p of PAIRS) { s += dist(mp(t, p[0]), rt(t, p[2])) + dist(mp(t, p[1]), rt(t, p[3])); c += dist(mp(t, p[0]), rt(t, p[3])) + dist(mp(t, p[1]), rt(t, p[2])); }
      if (c < K * s) cross.push(t);
    }
  }
  out.swaps[label][w] = { mediapipeTemporalJumps: mpTemporal, rtmwTemporalJumps: rtTemporal, rtmwVsMediapipeOpposite: cross };
}
}

// ---- turn detail: per 6 frames
out.turnDetail = [];
for (let t = 78; t <= 120; t += 3) {
  const f = rw.frames[t]; if (!f || !mpCpu.frames[t]) continue;
  const bx = f.slice(0, 17), xs = bx.map((p) => p[0]), ys = bx.map((p) => p[1]);
  const mx = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].map((i) => mp(t, i));
  const area = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  const marea = (Math.max(...mx.map((p) => p[0])) - Math.min(...mx.map((p) => p[0]))) * (Math.max(...mx.map((p) => p[1])) - Math.min(...mx.map((p) => p[1])));
  out.turnDetail.push({ t, bodyConf: f3(mean(bx.map((p) => p[2]))), handConf: f3(mean(f.slice(91, 133).map((p) => p[2]))), toeConf: f3(mean([17, 18, 20, 21].map((i) => f[i][2]))), areaRatioRtmwOverMp: f3(area / marea), bodyDiffPx: f1(mean(SHARED.map(([, mi, ri]) => dist(mp(t, mi), f[ri])))) });
}
console.log(JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(root, 'spike-cache', `${name}-metrics.json`), JSON.stringify(out, null, 1));

