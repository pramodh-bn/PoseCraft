// Audio panel (stage M3, Requirements 27 to 31, 5.1, 5.5). It owns the Web Audio side of the
// blend page: the source choice, the two upload inputs, mute and volume, the accent toggle and the
// two players (generated beat, clip/track crossfade). The page owns the transport and tells this
// panel when playback starts, stops or seeks (play, pause, seek, refresh).
//
// Clock: while a player is sounding and the AudioContext is running, `clockSeconds()` returns the
// audio clock position and the page draws the frame from it, so picture and sound cannot drift.
// With no sound (no tempo, no Web Audio, a failure) it returns null and the page keeps its own
// wall-clock playback.
//
// Node safety: nothing here touches AudioContext or OfflineAudioContext until the user presses Play
// or chooses a file, and every constructor is looked up on globalThis. Under Node (test/fakeDom.ts has
// no AudioContext) the panel shows "Audio is not available in this browser" and no audio call runs.
//
// Privacy: audio is decoded in memory from files the user chose. Nothing here uses the network.
import {
  availableAudioSources,
  initialAudioSourceState,
  selectAudioSource,
  type AudioSourceName,
  type AudioSourceState,
  type InitialAudioSourceInput,
} from '../audio/audioSource';
import { buildBeatSchedule, type BeatEvent } from '../audio/beatSchedule';
import {
  createCrossfadePlayer,
  crossfadeRates,
  decodeLocalAudio,
  type CrossfadePlayer,
} from '../audio/crossfade';
import { startGeneratedBeat, type GeneratedBeatHandle } from '../audio/generatedBeat';
import type { BeatStyle } from '../audio/spookySchedule';
import type { WorkingTempo } from '../tempo/tempoTypes';

export type ClipSlot = 'A' | 'B';

/** Everything the players need, in Output_Timeline seconds. Built by the page from its tempo state. */
export interface AudioPlan {
  /** Null when no Working_BPM exists (28.9). */
  workingBpm: number | null;
  tempo: Pick<WorkingTempo, 'scaleA' | 'scaleB' | 'warning'>;
  beatsA: number[];
  beatsB: number[];
  accentPoints: { a: number[]; b: number[] };
  window: { startSeconds: number; endSeconds: number };
  /** B_Start in seconds of Clip B's scaled timeline. */
  bStartSeconds: number;
  totalSeconds: number;
}

export interface AudioPanelHost {
  /** Null while no pair is loaded. */
  plan(): AudioPlan | null;
  /** True in the Compare cuts view. */
  compare(): boolean;
  /** Current transport position in seconds (frame / 30). */
  frameSeconds(): number;
  /** The source, the uploads or the texts changed (called from refresh). Optional. */
  onChange?(): void;
}

/** What the share panel records from: a node fed by the master gain. */
export interface RecordingTap {
  destination: MediaStreamAudioDestinationNode;
  release(): void;
}

export interface AudioPanel {
  /** New pair loaded (or cleared): stops sound and resets sources and uploads. */
  reset(info: { isSamplePair: boolean }): void;
  /** Decode the video's own audio for playback. Sample Clips have no File and pass null. */
  setClipFile(id: ClipSlot, file: Blob | null, offsetSeconds?: number): void;
  /** Call inside the Play click or key handler. Creates or resumes the AudioContext, starts sound. */
  play(seconds: number): void;
  pause(): void;
  seek(seconds: number): void;
  /** The plan, the compare mode or the tempo changed: update texts and the running player. */
  refresh(): void;
  /** Audio clock position while sound plays, otherwise null. */
  clockSeconds(): number | null;
  /** Why a recording would have no sound right now, or null when the active source can sound. */
  recordingBlocker(): string | null;
  /**
   * Call inside the Record click. Creates or resumes the AudioContext and connects a
   * MediaStreamAudioDestinationNode to the master gain, so the recording hears what the page plays.
   */
  openRecordingTap(): RecordingTap | { error: string };
  /** AudioContext time in milliseconds (0 before the context exists). */
  contextTimeMs(): number;
}

export const AUDIO_PANEL_MARKUP = `
<section class="panel" id="audio-panel" aria-labelledby="audio-heading">
  <h2 id="audio-heading">Sound</h2>
  <div class="settings-grid">
    <label>Sound to play
      <select id="sel-audio-source">
        <option value="generated beat">Generated beat</option>
        <option value="clip audio">Clip audio</option>
        <option value="uploaded track">Uploaded track</option>
      </select>
    </label>
    <label>Volume <input id="rng-audio-volume" type="range" min="0" max="100" step="1" value="80" /></label>
    <label>Beat style
      <select id="sel-beat-style">
        <option value="spooky" selected>Spooky</option>
        <option value="classic">Classic</option>
      </select>
    </label>
    <label class="checkbox-row"><input id="chk-audio-mute" type="checkbox" /> Mute</label>
    <label class="checkbox-row"><input id="chk-accents" type="checkbox" checked /> Extra kick on the dancer's big moves</label>
  </div>
  <div id="audio-active" class="readout"></div>
  <div id="audio-beat-line" class="readout"></div>
  <div id="audio-beat-note" class="status">Spooky: a generated gothic organ piece with pumping bass and heavy drums.</div>
  <div id="audio-clip-status" class="status"></div>
  <details class="adv">
    <summary>Use your own music</summary>
    <div class="settings-grid">
      <label>Your track for Clip A <input id="in-audio-a" type="file" accept="audio/*" /></label>
      <label>Your track for Clip B <input id="in-audio-b" type="file" accept="audio/*" /></label>
    </div>
    <div id="audio-upload-status" class="status"></div>
  </details>
  <div id="audio-compare-note" class="status"></div>
  <div id="audio-message" class="clamp" role="status"></div>
  <div id="audio-error" class="error" role="alert"></div>
</section>
`;

const NO_TEMPO_MESSAGE =
  'Set a tempo for at least one Clip before the beat can play. Use the tempo controls above (tap, the BPM field, or the beat tempo box).';
const COMPARE_NOTE =
  'Compare cuts plays only the generated beat at the beat tempo, whichever sound is chosen. Switch back to Clips and blend to hear clip audio or an uploaded track.';
const BEAT_NOTE: Record<BeatStyle, string> = {
  spooky: 'Spooky: a generated gothic organ piece with pumping bass and heavy drums.',
  classic: 'The generated beat is a simple generated drum loop (kick, clap and hi-hat) made in your browser. It is not a song or a full mix.',
};
const BEAT_STYLE_NAME: Record<BeatStyle, string> = { spooky: 'Spooky', classic: 'Classic' };
const NO_WEB_AUDIO = 'Audio is not available in this browser, so the pair plays without sound.';

type Ctor = new () => AudioContext;
type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

function audioContextCtor(): Ctor | null {
  const g = globalThis as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function offlineContextCtor(): OfflineCtor | null {
  const g = globalThis as unknown as { OfflineAudioContext?: OfflineCtor; webkitOfflineAudioContext?: OfflineCtor };
  return g.OfflineAudioContext ?? g.webkitOfflineAudioContext ?? null;
}

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e) || 'unknown error';
}

/**
 * The buffer from `offsetSeconds` on, so a trimmed clip's audio starts at the trim start (48.5). The whole
 * file is decoded as before; the copy stays in memory. Unchanged for a zero offset or when the copy fails.
 */
function trimBufferStart(dc: OfflineAudioContext, buf: AudioBuffer, offsetSeconds: number): AudioBuffer {
  const skip = Math.floor(Math.max(0, offsetSeconds) * buf.sampleRate);
  if (skip <= 0 || skip >= buf.length) return buf;
  try {
    const out = dc.createBuffer(buf.numberOfChannels, buf.length - skip, buf.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(skip), c);
    return out;
  } catch {
    return buf;
  }
}

/** Decoded buffers keyed by slot. */
type Buffers = Record<ClipSlot, AudioBuffer | null>;

export function mountAudioPanel(root: HTMLElement, host: AudioPanelHost): AudioPanel {
  const q = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const selectEl = q<HTMLSelectElement>('sel-audio-source');
  const volumeEl = q<HTMLInputElement>('rng-audio-volume');
  const muteEl = q<HTMLInputElement>('chk-audio-mute');
  const accentEl = q<HTMLInputElement>('chk-accents');
  const styleEl = q<HTMLSelectElement>('sel-beat-style');
  let beatStyle: BeatStyle = 'spooky';
  const uploadEls: Record<ClipSlot, HTMLInputElement> = { A: q('in-audio-a'), B: q('in-audio-b') };

  const clipBuffers: Buffers = { A: null, B: null };
  const uploadBuffers: Buffers = { A: null, B: null };
  let isSamplePair = true;
  let userChoseSource = false;
  let sourceState: AudioSourceState = initialAudioSourceState(inputFlags());
  let token = 0; // invalidates decodes of an earlier pair

  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let decodeCtx: OfflineAudioContext | null = null;
  let playing = false; // the page transport is playing
  let beat: GeneratedBeatHandle | null = null;
  let xfade: CrossfadePlayer | null = null;
  let xfadeSignature = '';
  let sounding: 'generated beat' | 'crossfade' | null = null;
  let anchorCtx = 0;
  let anchorOut = 0;

  function inputFlags(): InitialAudioSourceInput {
    return {
      isSamplePair,
      clipAHasAudio: clipBuffers.A !== null,
      clipBHasAudio: clipBuffers.B !== null,
      hasUploadedTrack: uploadBuffers.A !== null && uploadBuffers.B !== null,
      crossfadeCut: false, // Cut-4 is not applied: clip audio and uploaded track are built
    };
  }

  function fail(message: string): void {
    q('audio-error').textContent = message;
  }
  function note(message: string): void {
    q('audio-message').textContent = message;
  }
  function clearMessages(): void {
    q('audio-error').textContent = '';
    q('audio-message').textContent = '';
  }

  // ---- context ----
  /** Creates the AudioContext on first use and resumes it. Must run inside a user gesture. */
  function ensureContext(): AudioContext | null {
    if (ctx) {
      if (ctx.state === 'suspended') resume(ctx);
      return ctx;
    }
    const Ctor = audioContextCtor();
    if (!Ctor) {
      fail(NO_WEB_AUDIO);
      return null;
    }
    try {
      const c = new Ctor();
      const m = c.createGain();
      m.gain.value = masterLevel();
      m.connect(c.destination);
      ctx = c;
      master = m;
      c.addEventListener?.('statechange', onContextState);
      if (c.state === 'suspended') resume(c);
    } catch (e) {
      ctx = null;
      master = null;
      fail(`Audio could not start: ${messageOf(e)}`);
    }
    return ctx;
  }

  function resume(c: AudioContext): void {
    c.resume().catch((e: unknown) => {
      fail(`Audio could not start: ${messageOf(e)}`);
      stopSound();
    });
  }

  /** A context that starts suspended and later runs: re-place the sound at the picture position. */
  function onContextState(): void {
    if (ctx && ctx.state === 'running' && playing) startSound(host.frameSeconds());
  }

  function masterLevel(): number {
    if (muteEl.checked) return 0;
    const v = Number(volumeEl.value);
    return Math.min(1, Math.max(0, (Number.isFinite(v) ? v : 80) / 100));
  }

  function applyLevel(): void {
    if (master && ctx) master.gain.setTargetAtTime(masterLevel(), ctx.currentTime, 0.01);
  }

  // ---- decoding (in memory, local files only) ----
  function decoder(): OfflineAudioContext | null {
    if (decodeCtx) return decodeCtx;
    const Ctor = offlineContextCtor();
    if (!Ctor) return null;
    try {
      decodeCtx = new Ctor(1, 1, 44100);
    } catch {
      decodeCtx = null;
    }
    return decodeCtx;
  }

  // ---- source choice ----
  function effectiveSource(): AudioSourceName {
    return host.compare() ? 'generated beat' : sourceState.active;
  }

  function updateAvailability(): void {
    const flags = inputFlags();
    if (!userChoseSource) {
      sourceState = initialAudioSourceState(flags);
    } else {
      const available = availableAudioSources(flags);
      if (available.includes(sourceState.active)) {
        sourceState = { active: sourceState.active, available };
      } else {
        const lost = sourceState.active;
        sourceState = { active: 'generated beat', available };
        note(`The ${lost} is no longer available, so the audio switched to the generated beat.`);
      }
    }
    selectEl.value = sourceState.active;
    const a = clipBuffers.A !== null;
    const b = clipBuffers.B !== null;
    q('audio-clip-status').textContent = isSamplePair
      ? 'Sample clips have no audio, so clip audio is not available.'
      : `Clip audio: Clip A ${a ? 'has' : 'has no'} usable audio, Clip B ${b ? 'has' : 'has no'} usable audio.`;
  }

  function onSourceChange(): void {
    const requested = selectEl.value as AudioSourceName;
    clearMessages();
    userChoseSource = true;
    if (requested === 'uploaded track' && !(uploadBuffers.A && uploadBuffers.B)) {
      const missing = !uploadBuffers.A && !uploadBuffers.B ? 'Clip A and Clip B' : !uploadBuffers.A ? 'Clip A' : 'Clip B';
      note(`Upload an audio file for ${missing} first; staying on ${sourceState.active}.`);
      selectEl.value = sourceState.active;
      return;
    }
    const r = selectAudioSource(sourceState, requested, clipBuffers.A !== null, clipBuffers.B !== null);
    if (r.rejected) note(r.message ?? `Could not switch to ${requested}.`);
    sourceState = r.state;
    selectEl.value = sourceState.active;
    refresh();
  }

  async function onUpload(id: ClipSlot): Promise<void> {
    const input = uploadEls[id];
    const file = input.files?.[0];
    if (!file) return;
    const mine = token;
    clearMessages();
    const dc = decoder();
    if (!dc) {
      fail(`Audio could not be decoded in this browser, so "${file.name}" was not loaded.`);
      return;
    }
    q('audio-upload-status').textContent = `Decoding "${file.name}" for Clip ${id}...`;
    const buf = await decodeLocalAudio(dc, file);
    if (mine !== token) return;
    if (!buf) {
      uploadBuffers[id] = null;
      q('audio-upload-status').textContent = '';
      fail(`"${file.name}" is not an audio file this browser can decode, so Clip ${id} has no uploaded track.`);
    } else {
      uploadBuffers[id] = buf;
      q('audio-upload-status').textContent = `Clip ${id} uploaded track: "${file.name}" (${buf.duration.toFixed(1)} s).`;
    }
    updateAvailability();
    refresh();
  }

  // ---- players ----
  function stopSound(): void {
    try { beat?.stop(); } catch { /* already stopped */ }
    try { xfade?.stop(); } catch { /* already stopped */ }
    beat = null;
    xfade = null;
    sounding = null;
    xfadeSignature = '';
  }

  function schedule(plan: AudioPlan): BeatEvent[] {
    if (plan.workingBpm === null) return [];
    const compare = host.compare();
    return buildBeatSchedule(
      plan.workingBpm,
      plan.beatsA,
      plan.beatsB,
      plan.window,
      plan.totalSeconds,
      compare ? undefined : plan.accentPoints,
      accentEl.checked && !compare,
    );
  }

  function trackBuffers(): Buffers | null {
    return effectiveSource() === 'uploaded track' ? uploadBuffers : effectiveSource() === 'clip audio' ? clipBuffers : null;
  }

  function crossfadeSignature(plan: AudioPlan): string {
    const r = crossfadeRates(plan.tempo);
    return [plan.window.startSeconds, plan.window.endSeconds, plan.bStartSeconds, r.rateA, r.rateB, effectiveSource()].join('|');
  }

  /** Starts the player for the effective source at `seconds`. Shows a message when nothing can play. */
  function startSound(seconds: number): void {
    stopSound();
    const plan = host.plan();
    if (!plan) return;
    const c = ctx;
    if (!c || !master) {
      if (!audioContextCtor()) fail(NO_WEB_AUDIO);
      return;
    }
    const position = Math.max(0, seconds);
    const source = effectiveSource();
    if (source === 'generated beat') {
      if (plan.workingBpm === null) {
        note(NO_TEMPO_MESSAGE);
        return;
      }
      const mine = ++playerToken;
      let failed = false;
      const handle = startGeneratedBeat(c, schedule(plan), position, {
        style: beatStyle,
        ...(plan.workingBpm !== null ? { workingBpm: plan.workingBpm } : {}),
        destination: master,
        onError: (m) => {
          fail(`Audio could not start: ${m}`);
          failed = true;
          if (mine === playerToken) {
            beat = null;
            sounding = null;
          }
        },
      });
      if (failed) return;
      beat = handle;
      sounding = 'generated beat';
    } else {
      const bufs = trackBuffers()!;
      if (!bufs.A || !bufs.B) {
        const name = !bufs.A && !bufs.B ? 'Clip A and Clip B have' : !bufs.A ? 'Clip A has' : 'Clip B has';
        note(`${name} no ${source === 'clip audio' ? 'usable audio' : 'uploaded track'}, so nothing plays.`);
        return;
      }
      try {
        const rates = crossfadeRates(plan.tempo);
        xfade = createCrossfadePlayer(c, {
          bufferA: bufs.A,
          bufferB: bufs.B,
          window: plan.window,
          bStartSeconds: plan.bStartSeconds,
          rateA: rates.rateA,
          rateB: rates.rateB,
          destination: master,
        });
        xfade.start(position);
        xfadeSignature = crossfadeSignature(plan);
        sounding = 'crossfade';
      } catch (e) {
        xfade = null;
        sounding = null;
        fail(`Audio could not start: ${messageOf(e)}`);
        return;
      }
    }
    anchorCtx = c.currentTime;
    anchorOut = position;
  }
  let playerToken = 0;

  // ---- texts ----
  function updateTexts(): void {
    const plan = host.plan();
    const source = effectiveSource();
    q('audio-active').textContent = host.compare()
      ? `Playing: generated beat (Compare cuts view; chosen sound: ${sourceState.active}).`
      : `Playing: ${sourceState.active}.`;
    const bpm = plan?.workingBpm ?? null;
    const beatLine = q('audio-beat-line');
    if (source === 'generated beat') {
      beatLine.textContent = bpm === null ? NO_TEMPO_MESSAGE : `Beat style: ${BEAT_STYLE_NAME[beatStyle]}. Generated beat plays at ${bpm.toFixed(1)} BPM (the beat tempo of the pair).`;
    } else {
      beatLine.textContent = '';
    }
    q('audio-beat-note').textContent = BEAT_NOTE[beatStyle];
    q('audio-compare-note').textContent = host.compare() ? COMPARE_NOTE : '';
    if (!audioContextCtor()) q('audio-error').textContent = NO_WEB_AUDIO;
  }

  function refresh(): void {
    updateTexts();
    host.onChange?.();
    if (!playing) return;
    const plan = host.plan();
    if (!plan) { stopSound(); return; }
    const want = effectiveSource() === 'generated beat' ? 'generated beat' : 'crossfade';
    if (sounding !== want) {
      // Source switch, or sound that could not start earlier can start now (tempo set, upload added).
      if (ctx) startSound(clockSeconds() ?? host.frameSeconds());
      return;
    }
    if (beat) {
      if (plan.workingBpm === null) { stopSound(); note(NO_TEMPO_MESSAGE); return; }
      beat.setSchedule(schedule(plan), plan.workingBpm); // the next beat is at the new tempo, in phase with the position
    } else if (xfade && xfadeSignature !== crossfadeSignature(plan)) {
      startSound(clockSeconds() ?? host.frameSeconds());
    }
  }

  function clockSeconds(): number | null {
    if (!sounding || !ctx || ctx.state !== 'running') return null;
    return anchorOut + (ctx.currentTime - anchorCtx);
  }

  // ---- recording (stage M4) ----
  function recordingBlocker(): string | null {
    if (!audioContextCtor()) return NO_WEB_AUDIO + ' A recording needs sound, so Record is off.';
    const plan = host.plan();
    if (!plan) return 'Load a pair of clips before recording.';
    if (host.compare()) return 'Switch to "Clips and blend" to record. Compare cuts plays only the generated beat and shows three cuts.';
    if (muteEl.checked) return 'Untick Mute to record. The recording takes its sound from the page, so it would be silent.';
    const source = effectiveSource();
    if (source === 'generated beat') {
      return plan.workingBpm === null ? 'There is no sound to record yet. ' + NO_TEMPO_MESSAGE : null;
    }
    const bufs = trackBuffers();
    if (!bufs || !bufs.A || !bufs.B) {
      return `There is no sound to record: the ${source} is not available for both Clips. Pick the generated beat or add the missing audio.`;
    }
    return null;
  }

  function openRecordingTap(): RecordingTap | { error: string } {
    const c = ensureContext();
    if (!c || !master) return { error: 'Recording failed: audio could not start. ' + (q('audio-error').textContent || NO_WEB_AUDIO) };
    try {
      const destination = c.createMediaStreamDestination();
      const m = master;
      m.connect(destination);
      return {
        destination,
        release(): void {
          try { m.disconnect(destination); } catch { /* already disconnected */ }
        },
      };
    } catch (e) {
      return { error: `Recording failed: the audio could not be captured (${messageOf(e)}).` };
    }
  }

  // ---- events ----
  selectEl.addEventListener('change', onSourceChange);
  muteEl.addEventListener('change', () => host.onChange?.());
  volumeEl.addEventListener('input', applyLevel);
  muteEl.addEventListener('change', applyLevel);
  accentEl.addEventListener('change', refresh);
  // Beat style change (44.15): stop and start again at the same position. The schedule is a function of
  // output time, so the new style comes in in phase.
  styleEl.addEventListener('change', () => {
    beatStyle = styleEl.value === 'classic' ? 'classic' : 'spooky';
    updateTexts();
    if (playing && sounding === 'generated beat' && ctx) startSound(clockSeconds() ?? host.frameSeconds());
  });
  uploadEls.A.addEventListener('change', () => { void onUpload('A'); });
  uploadEls.B.addEventListener('change', () => { void onUpload('B'); });

  updateTexts();

  return {
    reset(info): void {
      token++;
      stopSound();
      playing = false;
      isSamplePair = info.isSamplePair;
      userChoseSource = false;
      clipBuffers.A = clipBuffers.B = null;
      uploadBuffers.A = uploadBuffers.B = null;
      for (const el of Object.values(uploadEls)) el.value = '';
      q('audio-upload-status').textContent = '';
      clearMessages();
      updateAvailability();
      updateTexts();
    },
    setClipFile(id, file, offsetSeconds = 0): void {
      if (!file) return;
      const dc = decoder();
      if (!dc) return;
      const mine = token;
      void decodeLocalAudio(dc, file).then((buf) => {
        if (mine !== token) return;
        clipBuffers[id] = buf && buf.duration >= 1 ? trimBufferStart(dc, buf, offsetSeconds) : null;
        updateAvailability();
        refresh();
      });
    },
    play(seconds): void {
      playing = true;
      clearMessages();
      if (!ensureContext()) return;
      startSound(seconds);
      updateTexts();
    },
    pause(): void {
      playing = false;
      stopSound();
    },
    seek(seconds): void {
      if (!playing || !sounding || !ctx) return;
      if (beat) beat.seekTo(seconds);
      else xfade?.seekTo(seconds);
      anchorCtx = ctx.currentTime;
      anchorOut = Math.max(0, seconds);
    },
    refresh,
    clockSeconds,
    recordingBlocker,
    openRecordingTap,
    contextTimeMs: () => (ctx ? ctx.currentTime * 1000 : 0),
  };
}
