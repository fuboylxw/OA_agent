import * as path from 'path';

export interface BrowserOcrReadbackResult {
  text: string;
  confidence?: number;
}

export interface BrowserOcrReadbackService {
  recognize(imagePath: string): Promise<BrowserOcrReadbackResult | null>;
}

export class TesseractBrowserOcrReadbackService implements BrowserOcrReadbackService {
  private workerPromise?: Promise<any | null>;
  private queue: Promise<unknown> = Promise.resolve();
  private permanentlyUnavailable = false;

  async recognize(imagePath: string): Promise<BrowserOcrReadbackResult | null> {
    const normalizedPath = String(imagePath || '').trim();
    if (!normalizedPath || this.permanentlyUnavailable) {
      return null;
    }

    return this.enqueue(async () => {
      const worker = await this.getWorker();
      if (!worker) {
        return null;
      }

      try {
        const recognized = await worker.recognize(normalizedPath);
        const text = String(recognized?.data?.text || '')
          .replace(/\s+/g, ' ')
          .trim();
        const confidence = Number(recognized?.data?.confidence);
        return {
          text,
          confidence: Number.isFinite(confidence) ? confidence : undefined,
        };
      } catch {
        return null;
      }
    });
  }

  private async getWorker(): Promise<any | null> {
    if (this.permanentlyUnavailable) {
      return null;
    }

    if (!this.workerPromise) {
      this.workerPromise = this.initializeWorker();
    }

    return this.workerPromise;
  }

  private async initializeWorker(): Promise<any | null> {
    try {
      const { createWorker, OEM } = require('tesseract.js');
      return await createWorker(
        this.resolveLanguages(),
        OEM?.LSTM_ONLY ?? 1,
        {
          cachePath: this.resolveCachePath(),
          langPath: process.env.BROWSER_OCR_LANG_PATH || undefined,
          gzip: true,
        },
      );
    } catch {
      this.permanentlyUnavailable = true;
      return null;
    }
  }

  private resolveLanguages() {
    const envValue = String(process.env.BROWSER_OCR_LANG || '').trim();
    return envValue || 'chi_sim+eng';
  }

  private resolveCachePath() {
    return path.join(process.cwd(), 'tmp', 'browser-runtime', 'ocr-cache');
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }
}

export const defaultBrowserOcrReadbackService = new TesseractBrowserOcrReadbackService();
