import type { RegistryReviewConfig } from "./import-review.ts";

export function startRegistryRefreshLifecycle(config?: RegistryReviewConfig) {
  if (!config?.refresh || !/^[a-f0-9]{40}$/i.test(config.commit)) return { close: async () => {} };
  const refresh = config.refresh;
  let closed = false;
  let pending: Promise<void> | undefined;
  const run = () => {
    if (closed || pending) return;
    pending = refresh().catch((error: unknown) => {
      console.warn(`[registry] withdrawal refresh unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => { pending = undefined; });
  };
  config.refresh = async () => { run(); };
  run();
  const timer = setInterval(run, 24 * 60 * 60 * 1000);
  timer.unref();
  return { close: async () => { closed = true; clearInterval(timer); await pending; } };
}
