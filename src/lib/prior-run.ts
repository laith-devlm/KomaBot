// Read before main.tsx's first-paint writes: applySkin stamps komabot-skin on every boot.
const PRIOR_RUN_KEYS = ["komabot-skin", "komabot-installed", "komabot-email-gate", "komabot-drafts", "komabot-show-threads"];

export function hasPriorRun(store: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return PRIOR_RUN_KEYS.some((key) => store?.getItem(key) != null);
  } catch {
    return false;
  }
}
