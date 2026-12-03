import { defineConfig } from 'vitest/config';

// Minimal typing so the config type-checks without @types/node.
declare const process: { env: Record<string, string | undefined> };

// Files that measure time or drive a real browser. They run one at a time, after every other test file
// has finished, so CPU-heavy geometry tests cannot starve them (the recording check, the 100 ms
// event-loop check and the audio timing check all read the wall clock).
const TIMING_SENSITIVE = [
  'test/generatedBeatTiming.test.ts', // headless Edge or Chrome, OfflineAudioContext
  'test/recordingIntegration.test.ts', // headless Edge or Chrome, MediaRecorder
  'test/motionTempo.test.ts', // times the synchronous chunks of the tempo analysis against 100 ms
];

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  test: {
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'parallel',
          include: ['test/**/*.test.ts'],
          exclude: TIMING_SENSITIVE,
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: 'sequential',
          include: TIMING_SENSITIVE,
          fileParallelism: false,
          maxWorkers: 1,
          sequence: { groupOrder: 2 },
        },
      },
    ],
  },
});
