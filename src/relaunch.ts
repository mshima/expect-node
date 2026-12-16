/**
 * The bin run again by a node of other options, which node takes only as it starts (`--enable-source-maps`, see
 * cli.ts): in its place, of its terminal, its signals and its exit code.
 */
import { spawn } from 'node:child_process';
import { constants } from 'node:os';

export const relaunch = async (...options: string[]): Promise<never> => {
  const child = spawn(process.execPath, [...process.execArgv, ...options, ...process.argv.slice(1)], { stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      // The Ctrl+C of a terminal reaches both already.
      if (signal !== 'SIGINT' || !process.stdin.isTTY) child.kill(signal);
    });
  }
  const code = await new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (exit, signal) => resolve(exit ?? 128 + constants.signals[signal!]));
  });
  process.exit(code);
};
