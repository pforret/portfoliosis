import { basename } from 'node:path';

/** What a build is doing. `made` counts the photos that were not in the cache; `measure` is for `check`, which makes no images. `sizes` are the long edges of the photo. */
export type Progress = { step: 'read' } | { step: 'photos'; done: number; total: number; made: number; file?: string; sizes?: number[]; measure?: true } | { step: 'pages' };

type Output = { isTTY?: boolean; columns?: number; write: (text: string) => unknown };
/** Between two lines about photos, where a line cannot be replaced, such as in a log file. */
const PAUSE = 5000;

/**
 * Shows the steps of a build, with a counter for the photos that stays on one line in a terminal.
 * After the first build only photos are worth a line: the rest takes no time, and would come back after every change.
 */
export function showProgress(output: Output = process.stdout, now: () => number = Date.now) {
  let first = true;
  let open = false;
  let last = now();
  const line = (text: string) => {
    end();
    output.write(`${text}\n`);
  };
  /** Closes the counter, so that other text starts on a line of its own. */
  function end(): void {
    if (open) output.write('\n');
    open = false;
  }
  function show(progress: Progress): void {
    if (progress.step === 'read') {
      if (first) line('Reading content/ ...');
      return;
    }
    if (progress.step === 'pages') {
      if (first) line('Making the pages ...');
      return;
    }
    const { done, total, made, file, measure } = progress;
    if (!done) {
      last = now();
      if (first) line(`Checking ${total} photo${total === 1 ? '' : 's'} ...`);
      return;
    }
    if (!made) return;
    const text = `${measure ? 'Measuring' : 'Making images'}: photo ${done} of ${total}`;
    if (output.isTTY) {
      // A line that wraps cannot be replaced.
      output.write(`\r\x1b[K${`${text}${file ? `  ${basename(file)}` : ''}`.slice(0, (output.columns || 80) - 1)}`);
      open = true;
    } else if (done === total || now() - last >= PAUSE) {
      last = now();
      line(text);
    }
  }
  return {
    show,
    /** The build is ready, or stopped by a mistake. */
    finish(ok: boolean): void {
      end();
      if (ok) first = false;
    },
  };
}
