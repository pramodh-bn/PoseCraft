// Pure helper for the "Swap A and B" button. It swaps the per-slot page state and rewrites the slot letter in
// the texts, so a status line "Clip A: ..." that moves to slot B reads "Clip B: ...". Swapping twice gives the
// original state back. No DOM, no extraction.
import type { Clip } from '../blend/types';
import type { VideoSize } from './blendPage';

/** Everything the page keeps per slot that belongs to the loaded clip. */
export interface SlotData {
  clip: Clip | null;
  file: File | null;
  /** Seconds of the source video where the Clip starts (trim start). */
  offset: number;
  size: VideoSize | null;
  /** Delegate text, for example " (GPU)". */
  delegateText: string;
  status: string;
  trimNote: string;
  error: string;
  /** Text of the "Sample dancer X loaded" label; empty for an uploaded video. */
  sampleLabel: string;
  sampleLoaded: boolean;
}

export interface SlotPair { A: SlotData; B: SlotData }

/** Replaces "Clip A" with "Clip B" and the reverse, and "dancer A" with "dancer B" and the reverse, in one pass. */
export function swapSlotLetters(text: string): string {
  return text.replace(/\b(Clip|dancer) ([AB])\b/g, (_m, word: string, letter: string) => `${word} ${letter === 'A' ? 'B' : 'A'}`);
}

function moved(d: SlotData): SlotData {
  return {
    ...d,
    delegateText: swapSlotLetters(d.delegateText),
    status: swapSlotLetters(d.status),
    trimNote: swapSlotLetters(d.trimNote),
    error: swapSlotLetters(d.error),
    sampleLabel: swapSlotLetters(d.sampleLabel),
  };
}

/** The pair with the two slots exchanged. `swapSlots(swapSlots(p))` equals `p`. */
export function swapSlots(p: SlotPair): SlotPair {
  return { A: moved(p.B), B: moved(p.A) };
}
