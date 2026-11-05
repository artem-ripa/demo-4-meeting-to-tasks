import { describe, expect, it } from 'vitest';
import { runProcess } from '../../src/lib/process.js';

describe('runProcess', () => {
  it('captures stdout, stderr and the exit code', async () => {
    const script = "process.stdout.write('out'); process.stderr.write('err'); process.exit(3)";
    const result = await runProcess(process.execPath, ['-e', script]);
    expect(result).toEqual({ stdout: 'out', stderr: 'err', exitCode: 3 });
  });

  it('does not interpret arguments through a shell', async () => {
    const hostile = '; echo pwned';
    const result = await runProcess(process.execPath, ['-p', 'process.argv[1]', hostile]);
    expect(result.stdout.trim()).toBe(hostile);
  });

  it('rejects when the binary does not exist', async () => {
    await expect(runProcess('definitely-not-a-binary', [])).rejects.toThrow();
  });
});
