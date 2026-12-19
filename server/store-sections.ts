import { ensureSections } from "./section-context.ts";
import { grantNewDepartments } from "./department-grants.ts";
import type { Store } from "./store.ts";

export function rememberStoreSections(store: Store, names: (string | undefined)[], startup: boolean, grant: boolean, emit: () => void): void {
  if (!names.some((name) => name?.trim())) return;
  try {
    const added = ensureSections(names);
    if (added.length) {
      emit();
      if (grant) grantNewDepartments(store, added);
    }
  } catch (error) {
    if (!startup) throw error;
    console.warn(`[teams] Startup could not register team names; saved teams and shared instructions were left unchanged: ${(error as Error).message}`);
  }
}
