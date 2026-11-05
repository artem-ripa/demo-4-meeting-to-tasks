import { AppError } from '../lib/errors.js';
import { runProcess, type RunResult } from '../lib/process.js';
import { parseSilenceLog, type SilenceRange } from './chunking.js';

export interface MediaTools {
  probeDurationSeconds(path: string): Promise<number>;
  /** Extracts the audio track as compressed mono 16 kHz, which is what STT needs. */
  normalizeAudio(input: string, output: string): Promise<void>;
  detectSilences(path: string): Promise<SilenceRange[]>;
  extractRange(input: string, output: string, start: number, duration: number): Promise<void>;
}

type Run = (command: string, args: readonly string[]) => Promise<RunResult>;

const FFMPEG_BASE = ['-nostdin', '-hide_banner', '-nostats', '-y'];
const SILENCE_FILTER = 'silencedetect=noise=-35dB:d=0.4';

// The tool's stderr can contain file metadata, so it is deliberately left out of the error.
const mediaFailure = () =>
  new AppError('MEDIA_PROCESSING_FAILED', 'The file could not be processed as audio or video', 422);

export function createFfmpegTools(run: Run = runProcess): MediaTools {
  const ffmpeg = async (args: readonly string[]) => {
    const result = await run('ffmpeg', [...FFMPEG_BASE, ...args]).catch(() => {
      throw mediaFailure();
    });
    if (result.exitCode !== 0) throw mediaFailure();
    return result;
  };

  return {
    async probeDurationSeconds(path) {
      const result = await run('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'csv=p=0',
        path,
      ]).catch(() => {
        throw mediaFailure();
      });
      const duration = Number(result.stdout.trim());
      if (result.exitCode !== 0 || !Number.isFinite(duration) || duration <= 0) {
        throw mediaFailure();
      }
      return duration;
    },

    async normalizeAudio(input, output) {
      await ffmpeg([
        '-i',
        input,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '32k',
        output,
      ]);
    },

    async detectSilences(path) {
      const result = await ffmpeg(['-i', path, '-af', SILENCE_FILTER, '-f', 'null', '-']);
      return parseSilenceLog(result.stderr);
    },

    async extractRange(input, output, start, duration) {
      await ffmpeg([
        '-ss',
        start.toFixed(3),
        '-t',
        duration.toFixed(3),
        '-i',
        input,
        '-c',
        'copy',
        output,
      ]);
    },
  };
}
