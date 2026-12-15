/** Identical calls made while one is running share its result instead of starting another. */
export function singleFlight<Args extends unknown[], T>(
  work: (...args: Args) => Promise<T>,
): (...args: Args) => Promise<T> {
  const running = new Map<string, Promise<T>>();
  return (...args) => {
    const key = JSON.stringify(args);
    const current = running.get(key);
    if (current) return current;
    const started = work(...args).finally(() => running.delete(key));
    running.set(key, started);
    return started;
  };
}
