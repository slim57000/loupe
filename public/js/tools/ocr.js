// Reading the words of a picture on this device (Tesseract.js, served by our own server).
// Loaded only when the person asks for it. Nothing leaves the device.

import { cleanOcr } from '../lib/ocr-clean.js';

const BASE = {
  script: '/vendor/tesseract/tesseract.min.js',
  workerPath: '/vendor/tesseract/worker.min.js',
  corePath: '/vendor/tesseract-core/',
  langPath: '/vendor/tesseract-lang'
};
const READ_TIMEOUT_MS = 180000;
// Getting the reader ready (a script and the language data, about 3 MB) must not last for ever on a bad connection.
const LOAD_TIMEOUT_MS = 60000;

let scriptPromise = null;

function loadScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  scriptPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = BASE.script;
    script.async = true;
    script.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('missing')));
    script.onerror = () => {
      scriptPromise = null; // allow a new try later
      reject(new Error('unavailable'));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

export class ReaderError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // 'unavailable' | 'failed' | 'cancelled' | 'timeout'
  }
}

/**
 * One reader per picture screen. Call dispose() when leaving.
 * options (for tests): { loadTimeoutMs, readTimeoutMs, loadLibrary }
 */
export function createReader({ loadTimeoutMs = LOAD_TIMEOUT_MS, readTimeoutMs = READ_TIMEOUT_MS, loadLibrary = loadScript } = {}) {
  let worker = null;
  let onStage = () => {};
  let cancelled = false;
  let stopNow = null;
  let generation = 0; // changes when the reader is stopped, so that a late start does not stay alive

  async function ensureWorker() {
    if (worker) return worker;
    const mine = generation;
    const Tesseract = await loadLibrary();
    const created = await Tesseract.createWorker('eng', 1, {
      workerPath: BASE.workerPath,
      corePath: BASE.corePath,
      langPath: BASE.langPath,
      gzip: true,
      logger: (message) => {
        const progress = Number.isFinite(message?.progress) ? message.progress : 0;
        onStage(message?.status === 'recognizing text' ? 'reading' : 'preparing', progress);
      }
    });
    if (mine !== generation) {
      try { await created.terminate(); } catch { /* already stopped */ }
      throw new ReaderError('cancelled');
    }
    worker = created;
    return worker;
  }

  /**
   * Read a picture (Blob or canvas).
   * onProgress(stage, fraction): stage is "preparing" or "reading"; fraction between 0 and 1.
   * Returns { text, words } cleaned, or throws ReaderError.
   */
  async function read(image, onProgress = () => {}) {
    cancelled = false;
    onStage = onProgress;
    let timer;
    let loadTimer;
    // cancelling must free the screen at once, even if the reader never answers
    const stopper = new Promise((_, reject) => { stopNow = () => reject(new ReaderError('cancelled')); });
    stopper.catch(() => {});
    try {
      onProgress('preparing', 0);
      // the language data may never arrive (slow or blocked connection): give up after a while
      const loading = new Promise((_, reject) => { loadTimer = setTimeout(() => reject(new ReaderError('unavailable')), loadTimeoutMs); });
      loading.catch(() => {});
      const instance = await Promise.race([ensureWorker(), loading, stopper]);
      clearTimeout(loadTimer);
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new ReaderError('timeout')), readTimeoutMs); });
      timeout.catch(() => {});
      const result = await Promise.race([instance.recognize(image), timeout, stopper]);
      if (cancelled) throw new ReaderError('cancelled');
      return cleanOcr(result?.data);
    } catch (error) {
      if (error instanceof ReaderError) {
        if (error.code === 'timeout' || error.code === 'unavailable') await dispose();
        throw error;
      }
      if (cancelled) throw new ReaderError('cancelled');
      await dispose();
      throw new ReaderError(error?.message === 'unavailable' ? 'unavailable' : 'failed');
    } finally {
      clearTimeout(timer);
      clearTimeout(loadTimer);
      stopNow = null;
    }
  }

  async function dispose() {
    generation += 1;
    const current = worker;
    worker = null;
    try {
      await current?.terminate();
    } catch { /* already stopped */ }
  }

  return {
    read,
    async cancel() {
      cancelled = true;
      stopNow?.();
      await dispose();
    },
    dispose
  };
}
