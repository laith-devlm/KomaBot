import { Store } from "./store.ts";
import { createPresetStore } from "./presets.ts";
import type { InstallJournal } from "./install-journal.ts";

export function createInstallStores(journal: InstallJournal, options: [
  ConstructorParameters<typeof Store>[0],
  ConstructorParameters<typeof Store>[1],
  ConstructorParameters<typeof Store>[2],
  ConstructorParameters<typeof Store>[3],
  ConstructorParameters<typeof Store>[4],
]) {
  const lookup = (id: string) => journal.availabilityRecord(id);
  const presetStore = createPresetStore();
  return { store: new Store(...options, lookup), presetStore };
}
