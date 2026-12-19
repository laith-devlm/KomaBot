const NAMES = [
  "Acorn", "Aero", "Agate", "Aster", "Aurum", "Azuki", "Balsa", "Beryl",
  "Birch", "Boba", "Brio", "Caldera", "Canopy", "Caper", "Cedar", "Chai",
  "Cinder", "Coral", "Cove", "Cricket", "Dahlia", "Dune", "Elm", "Fable",
  "Flint", "Garnet", "Ginkgo", "Halo", "Hana", "Heron", "Isla", "Jade",
  "Kumo", "Larch", "Lilt", "Lotus", "Lyra", "Maru", "Meadow", "Mica",
  "Minka", "Nori", "Ocher", "Orchid", "Oriel", "Osier", "Pika", "Pine",
  "Pip", "Pippin", "Quartz", "Reed", "Rune", "Sable", "Saffron", "Shiso",
  "Sola", "Sorrel", "Sumac", "Taro", "Tempo", "Thimble", "Topaz", "Yuzu",
];

export function pickBotName(taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()));
  const free = NAMES.filter((n) => !used.has(n.toLowerCase()));
  if (free.length > 0) return free[Math.floor(Math.random() * free.length)];
  const base = NAMES[Math.floor(Math.random() * NAMES.length)];
  for (let i = 2; ; i++) {
    if (!used.has(`${base.toLowerCase()} ${i}`)) return `${base} ${i}`;
  }
}

const PICKED = new Set(NAMES.map((name) => name.toLowerCase()));

/** A name pickBotName could have given ("Yuzu", "Yuzu 2"): New bot sends one from /api/bot-defaults' suggestedName. */
export function isPickedBotName(name: string): boolean {
  return PICKED.has(name.trim().toLowerCase().replace(/ \d+$/, ""));
}
