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

/** One reader per picture screen. Call dispose() when leaving. */
export function createReader() {
  let worker = null;
  let onStage = () => {};
  let cancelled = false;
  let stopNow = null;

  async function ensureWorker() {
    if (worker) return worker;
    const Tesseract = await loadScript();
    worker = await Tesseract.createWorker('eng', 1, {
      workerPath: BASE.workerPath,
      corePath: BASE.corePath,
      langPath: BASE.langPath,
      gzip: true,
      logger: (message) => {
        const progress = Number.isFinite(message?.progress) ? message.progress : 0;
        onStage(message?.status === 'recognizing text' ? 'reading' : 'preparing', progress);
      }
    });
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
    // cancelling must free the screen at once, even if the reader never answers
    const stopper = new Promise((_, reject) => { stopNow = () => reject(new ReaderError('cancelled')); });
    stopper.catch(() => {});
    try {
      onProgress('preparing', 0);
      const instance = await Promise.race([ensureWorker(), stopper]);
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new ReaderError('timeout')), READ_TIMEOUT_MS); });
      timeout.catch(() => {});
      const result = await Promise.race([instance.recognize(image), timeout, stopper]);
      if (cancelled) throw new ReaderError('cancelled');
      return cleanOcr(result?.data);
    } catch (error) {
      if (error instanceof ReaderError) {
        if (error.code === 'timeout') await dispose();
        throw error;
      }
      if (cancelled) throw new ReaderError('cancelled');
      await dispose();
      throw new ReaderError(error?.message === 'unavailable' ? 'unavailable' : 'failed');
    } finally {
      clearTimeout(timer);
      stopNow = null;
    }
  }

  async function dispose() {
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
