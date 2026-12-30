interface TextureJob<T = unknown> {
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
  current: () => boolean;
}
const queue: TextureJob<any>[] = [];
let active = 0;
const CONCURRENCY = 2;

/** Bound transient decode/composite memory across every scene, including exports.
 * Obsolete AI edits are discarded before any pixels are decoded or allocated.
 */
export function scheduleTextureWork<T>(
  run: () => Promise<T>,
  current: () => boolean,
): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve, reject) => {
    queue.push({ run, current, resolve, reject });
    drain();
  });
}
function drain() {
  while (active < CONCURRENCY && queue.length) {
    const job = queue.shift()!;
    if (!job.current()) {
      job.resolve(undefined);
      continue;
    }
    active++;
    Promise.resolve()
      .then(() => (job.current() ? job.run() : undefined))
      .then(job.resolve, job.reject)
      .finally(() => {
        active--;
        drain();
      });
  }
}
