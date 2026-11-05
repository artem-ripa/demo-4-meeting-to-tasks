export const DEMO_FIXTURES = ['01-uk-explicit', '02-en-explicit', '18-en-long-mixed'] as const;

const VOICE_BY_SPEAKER: Record<string, string> = {
  olena: 'nova',
  taras: 'onyx',
  iryna: 'shimmer',
  mark: 'echo',
  sofia: 'coral',
  guest: 'ash',
};

const FALLBACK_VOICE = 'alloy';

export const voiceFor = (speaker: string) => VOICE_BY_SPEAKER[speaker] ?? FALLBACK_VOICE;

/** ffmpeg concat list. Single quotes are doubled up as the concat demuxer requires. */
export function renderConcatList(paths: readonly string[]): string {
  return paths.map((path) => `file '${path.replaceAll("'", "'\\''")}'`).join('\n');
}
