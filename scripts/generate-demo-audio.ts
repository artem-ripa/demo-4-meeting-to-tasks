/**
 * Voices invented meetings with OpenAI text-to-speech, so anyone can try the system without
 * real recordings. Output goes to demo-audio/, which is git-ignored. Costs a few cents per file.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import OpenAI from 'openai';
import { loadFixtures, type FixtureMeeting } from '../evals/lib/fixtures.js';
import { DEMO_FIXTURES, renderConcatList, voiceFor } from './lib/demo-audio.js';
import { requireEnv, runScript } from './lib/env.js';

const OUTPUT_DIR = 'demo-audio';
const TTS_MODEL = process.env.TTS_MODEL ?? 'gpt-4o-mini-tts';

async function synthesize(openai: OpenAI, meeting: FixtureMeeting, workDir: string) {
  const paths: string[] = [];
  for (const [index, segment] of meeting.segments.entries()) {
    const speech = await openai.audio.speech.create({
      model: TTS_MODEL,
      voice: voiceFor(segment.speaker),
      input: segment.text,
      response_format: 'mp3',
    });
    const path = join(workDir, `${index}.mp3`);
    writeFileSync(path, Buffer.from(await speech.arrayBuffer()));
    paths.push(resolve(path));
  }
  return paths;
}

function concatenate(paths: readonly string[], workDir: string, output: string): void {
  const list = join(workDir, 'list.txt');
  writeFileSync(list, renderConcatList(paths));
  const result = spawnSync('ffmpeg', [
    '-nostdin',
    '-y',
    '-loglevel',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    list,
    '-c',
    'copy',
    output,
  ]);
  if (result.status !== 0) throw new Error(`ffmpeg failed for ${output}`);
}

runScript(async () => {
  const env = requireEnv('OPENAI_API_KEY');
  const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const fixtures = loadFixtures('evals/fixtures').filter(({ meeting }) =>
    (DEMO_FIXTURES as readonly string[]).includes(meeting.id),
  );

  for (const { meeting } of fixtures) {
    const workDir = mkdtempSync(join(tmpdir(), 'mtt-demo-'));
    try {
      const paths = await synthesize(openai, meeting, workDir);
      const output = join(OUTPUT_DIR, `${meeting.id}.mp3`);
      concatenate(paths, workDir, output);
      console.log(`Created ${output}`);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
});
