/** How long to wait for `loadedmetadata` before giving up (ms). */
export const LOAD_TIMEOUT_MS = 15_000;
/** After this much silence, a muted play() then pause() primes decoding (iOS Safari). */
export const PRIME_AFTER_MS = 3_000;

/** `timeout`: the browser never settled the load. `decode`: the element reported an error. */
export class VideoLoadError extends Error {
  constructor(readonly kind: 'timeout' | 'decode') {
    super(kind);
    this.name = 'VideoLoadError';
  }
}

export interface LoadVideoDeps {
  document: Pick<Document, 'createElement' | 'body'>;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

export interface LoadVideoOptions {
  timeoutMs?: number;
  primeAfterMs?: number;
  deps?: LoadVideoDeps;
}

/** Detaches a video created by `loadVideo` and frees its source. Safe to call twice. */
export function releaseVideo(video: HTMLVideoElement): void {
  try {
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch {
    // Nothing useful to do if the element is already gone.
  }
  video.remove();
}

/**
 * Opens `url` in a hidden video element attached to the DOM, set up the way iOS
 * Safari needs (attributes, explicit load()). Rejects with VideoLoadError after
 * `timeoutMs`. On success the element stays attached until `releaseVideo`.
 */
export function loadVideo(url: string, options: LoadVideoOptions = {}): Promise<HTMLVideoElement> {
  const timeoutMs = options.timeoutMs ?? LOAD_TIMEOUT_MS;
  const primeAfterMs = Math.min(options.primeAfterMs ?? PRIME_AFTER_MS, timeoutMs);
  const deps: LoadVideoDeps = options.deps ?? {
    document,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  };

  return new Promise((resolve, reject) => {
    const video = deps.document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('preload', 'auto');
    // Not display:none, which some iOS versions treat as non-decoding.
    Object.assign(video.style, {
      position: 'fixed', width: '1px', height: '1px', opacity: '0', pointerEvents: 'none', left: '0', top: '0',
    });

    let primeTimer: unknown;
    let timeoutTimer: unknown;
    const finish = (error: VideoLoadError | null): void => {
      deps.clearTimeout(primeTimer);
      deps.clearTimeout(timeoutTimer);
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('error', onError);
      if (error) {
        releaseVideo(video);
        reject(error);
      } else {
        resolve(video);
      }
    };
    const onMeta = (): void => finish(null);
    const onError = (): void => finish(new VideoLoadError('decode'));
    video.addEventListener('loadedmetadata', onMeta, { once: true });
    video.addEventListener('error', onError, { once: true });

    primeTimer = deps.setTimeout(() => {
      try {
        const p = video.play() as Promise<void> | undefined;
        void Promise.resolve(p).then(() => video.pause(), () => {});
      } catch {
        // The overall timeout still decides.
      }
    }, primeAfterMs);
    timeoutTimer = deps.setTimeout(() => finish(new VideoLoadError('timeout')), timeoutMs);

    deps.document.body.appendChild(video);
    video.src = url;
    video.load();
  });
}
