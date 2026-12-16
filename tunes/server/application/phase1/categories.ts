import { categoryKeys } from "../../../shared/explorersContract";

type Setting = { category: string; displayOrder: number; pinnedOrder: number | null; isPublic: boolean };
type Snapshot = { accountId: string; categories: readonly Setting[] };
export class SettingsConflict extends Error {
  constructor() { super("revision"); }
}

// Freeze the legacy contract when the shared enum grows.
const legacy = ["places", "guides", "movies", "books", "games", "apps", "products", "people"] as const satisfies readonly (typeof categoryKeys)[number][];
function shape(rows: readonly Setting[]) {
  const keys = new Set(rows.map(row => row.category));
  if (keys.size !== rows.length || !legacy.every(key => keys.has(key))) throw new SettingsConflict();
  if (keys.size === legacy.length) return "legacy";
  if (keys.size === legacy.length + 1 && keys.has("music")) return "retired";
  if (keys.size === legacy.length + 1 && keys.has("experiences")) return "expanded";
  throw new SettingsConflict();
}

export function mergeSettings(current: Snapshot & {revision: number}, incoming: Snapshot, expectedRevision: number): Setting[] {
  if (current.accountId !== incoming.accountId || current.revision !== expectedRevision) throw new SettingsConflict();
  const stored = shape(current.categories);
  const submitted = shape(incoming.categories);
  const rows = incoming.categories.filter(row => row.category !== "music");
  if (submitted === "expanded" && stored !== "expanded") throw new SettingsConflict();
  if (stored === "expanded" && submitted !== "expanded") {
    const ninth = current.categories.find(row => row.category === "experiences")!;
    if (ninth.isPublic || ninth.pinnedOrder !== null) throw new SettingsConflict();
    rows.push(ninth);
  }
  const pins = rows.flatMap(row => row.pinnedOrder === null ? [] : [row.pinnedOrder]);
  if (new Set(rows.map(row => row.displayOrder)).size !== rows.length || new Set(pins).size !== pins.length)
    throw new SettingsConflict();
  return rows;
}
