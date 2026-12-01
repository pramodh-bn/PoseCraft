import { ROOT_JOINT, SKELETON_BONES, type JointName } from '../blend/skeleton';
import type { PoseFrame } from '../blend/types';
import type { RawClip } from './poseExtractor';

export const SAMPLE_SCHEMA_VERSION = 1;
export const SAMPLE_DECIMALS = 5;
export const EXPORT_COMMAND_HINT = 'npm run export-samples -- <videoA> <videoB>';

/** Sample_Rate (Requirement 4.2). Kept local so this module has no MediaPipe dependency. */
const SAMPLE_RATE = 30;

export interface SampleFrame {
  joints: Record<JointName, [number, number, number]>;
  hipScreen: [number, number];
}

export interface SampleClipFile {
  schemaVersion: 1;
  sampleRate: number;
  videoWidth: number;
  videoHeight: number;
  frames: (SampleFrame | null)[];
}

export interface SampleMeta { videoWidth: number; videoHeight: number; sampleRate?: number; }

export class SampleClipError extends Error {
  constructor(
    message: string,
    public fileName: string,
    public kind: 'invalid-json' | 'invalid-structure' | 'unsupported-version',
  ) {
    super(message);
    this.name = 'SampleClipError';
  }
}

const JOINT_NAMES: readonly JointName[] = [ROOT_JOINT, ...SKELETON_BONES.map((b) => b.child)];

const FACTOR = 10 ** SAMPLE_DECIMALS;

export function roundSample(x: number): number {
  const r = Math.round(x * FACTOR) / FACTOR;
  return r === 0 ? 0 : r;
}

function finite(x: number, path: string): number {
  if (!Number.isFinite(x)) throw new Error(`Non-finite coordinate at ${path}`);
  return roundSample(x);
}

export function serializeSampleClip(raw: RawClip, meta: SampleMeta): string {
  const frames = raw.frames.map((f, i) => {
    if (f === null) return null;
    const joints = {} as Record<JointName, [number, number, number]>;
    for (const name of JOINT_NAMES) {
      const p = f.joints[name];
      const path = `frames[${i}].joints.${name}`;
      joints[name] = [finite(p.x, path), finite(p.y, path), finite(p.z, path)];
    }
    const path = `frames[${i}].hipScreen`;
    const hipScreen: [number, number] = [finite(f.hipScreen.x, path), finite(f.hipScreen.y, path)];
    return { joints, hipScreen };
  });
  const file: SampleClipFile = {
    schemaVersion: SAMPLE_SCHEMA_VERSION,
    sampleRate: meta.sampleRate ?? SAMPLE_RATE,
    videoWidth: meta.videoWidth,
    videoHeight: meta.videoHeight,
    frames,
  };
  return JSON.stringify(file);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteArray(v: unknown, n: number): v is number[] {
  return Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

export function parseSampleClip(
  json: string,
  fileName: string,
): { raw: RawClip; meta: Required<SampleMeta> } {
  const bad = (detail: string): SampleClipError =>
    new SampleClipError(
      `Sample file "${fileName}" is not valid: ${detail}. Regenerate it with: ${EXPORT_COMMAND_HINT}`,
      fileName,
      'invalid-structure',
    );

  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new SampleClipError(
      `Sample file "${fileName}" is not valid JSON. Regenerate it with: ${EXPORT_COMMAND_HINT}`,
      fileName,
      'invalid-json',
    );
  }
  if (!isObject(data)) throw bad('the top level is not an object');
  const version = data.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw bad('schemaVersion is missing or not an integer');
  }
  if (version !== SAMPLE_SCHEMA_VERSION) {
    throw new SampleClipError(
      `Sample file "${fileName}" has schema version ${version}, but only version ${SAMPLE_SCHEMA_VERSION} is supported.`,
      fileName,
      'unsupported-version',
    );
  }
  if (data.sampleRate !== SAMPLE_RATE) throw bad(`sampleRate must be ${SAMPLE_RATE}`);
  if (!isPositiveInt(data.videoWidth)) throw bad('videoWidth must be a positive integer');
  if (!isPositiveInt(data.videoHeight)) throw bad('videoHeight must be a positive integer');
  if (!Array.isArray(data.frames) || data.frames.length === 0) {
    throw bad('frames must be a non-empty array');
  }

  const frames: (PoseFrame | null)[] = [];
  for (let i = 0; i < data.frames.length; i++) {
    const f: unknown = data.frames[i];
    if (f === null) { frames.push(null); continue; }
    if (!isObject(f)) throw bad(`frames[${i}] must be null or an object`);
    if (!isObject(f.joints)) throw bad(`frames[${i}].joints must be an object`);
    const joints = {} as PoseFrame['joints'];
    for (const name of JOINT_NAMES) {
      const p = f.joints[name];
      if (!isFiniteArray(p, 3)) {
        throw bad(`frames[${i}].joints.${name} must be an array of 3 finite numbers`);
      }
      joints[name] = { x: p[0], y: p[1], z: p[2] };
    }
    if (!isFiniteArray(f.hipScreen, 2)) {
      throw bad(`frames[${i}].hipScreen must be an array of 2 finite numbers`);
    }
    frames.push({ joints, hipScreen: { x: f.hipScreen[0], y: f.hipScreen[1] } });
  }

  return {
    raw: { frames },
    meta: { videoWidth: data.videoWidth, videoHeight: data.videoHeight, sampleRate: SAMPLE_RATE },
  };
}
