import catalogData from "../data/catalog.json" with { type: "json" };

type Category = "building" | "hero" | "trap" | "guardian";
export type CatalogItem = {
  name: string;
  category: Category;
  type: string;
  resource: string;
  levels: Record<string, readonly number[] | undefined>;
};
export const catalog: Record<string, CatalogItem> = catalogData as Record<string, CatalogItem>;
const sections = ["buildings", "traps", "heroes", "guardians"] as const;
const TOWN_HALL = 1000001;
const HERO_HALL = 1000071;
const GUARDIAN_SHRINE = 1000105;
const BUILDER_HUTS = new Set([1000015, 1000064]);
const day = 86_400;
const categoryPriority = ["Army", "hero", "Defense", "Resource", "guardian", "trap", "Worker"];

type Entry = { data: number; lvl: number; count: number; timer: number; gearedUp?: boolean };
export type Village = { tag: string; timestamp: number; entries: Entry[] };
export type ActiveUpgrade = { key: string; name: string; level: number; endsAt: number };
type Suggestion = {
  name: string;
  level: number;
  cost: number;
  seconds: number;
  resource: string;
  type: string;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function integer(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

export function parseVillage(raw: string, now = Math.floor(Date.now() / 1_000)): Village {
  const payload: unknown = JSON.parse(raw.replace(/^\uFEFF/, ""));
  if (!record(payload) || typeof payload.tag !== "string" || !/^#[A-Z0-9]{3,15}$/i.test(payload.tag)
      || !integer(payload.timestamp, 1_500_000_000, now + 300) || !Array.isArray(payload.buildings)) {
    throw new Error("Send a fresh in-game village export with a player tag, timestamp, and buildings.");
  }

  const entries: Entry[] = [];
  for (const section of sections) {
    const rows = payload[section] ?? [];
    if (!Array.isArray(rows) || rows.length > 1_000) throw new Error(`Invalid ${section} list.`);
    for (const row of rows) {
      // The Crafting Station can be exported as a container of modules without its own level.
      if (section === "buildings" && record(row) && row.data === 1000097 && Array.isArray(row.types)) continue;
      if (!record(row) || !integer(row.data, 1, 999_999_999) || !integer(row.lvl, 0, 500)) {
        throw new Error(`Invalid ${section} entry.`);
      }
      const timer = row.timer ?? 0;
      const count = timer ? 1 : (row.cnt ?? 1);
      if (!integer(timer, 0, 90 * day) || !integer(count, 1, 1_000)) {
        throw new Error(`Invalid ${section} timer or quantity.`);
      }
      entries.push({ data: row.data, lvl: row.lvl, count, timer, gearedUp: Boolean(row.gear_up) });
    }
  }
  if (!entries.some(entry => entry.data === TOWN_HALL)) throw new Error("Home Village Town Hall is missing.");
  return { tag: payload.tag.toUpperCase(), timestamp: payload.timestamp, entries };
}

export function activeUpgrades(village: Village): ActiveUpgrade[] {
  return village.entries.flatMap((entry, index) => {
    if (!entry.timer) return [];
    return [{
      key: `${entry.data}:${entry.lvl + 1}:${index}`,
      name: catalog[entry.data]?.name ?? `Upgrade ${entry.data}`,
      level: entry.lvl + 1,
      endsAt: village.timestamp + entry.timer,
    }];
  }).sort((left, right) => left.endsAt - right.endsAt);
}

export function plan(village: Village, now = Math.floor(Date.now() / 1_000)) {
  const active = activeUpgrades(village).filter(upgrade => upgrade.endsAt > now);
  const builders = village.entries
    .filter(entry => BUILDER_HUTS.has(entry.data) && entry.lvl > 0)
    .reduce((total, entry) => total + entry.count, 0);
  const projectedLevel = (entry: Entry) =>
    entry.lvl + Number(entry.timer > 0 && village.timestamp + entry.timer <= now);
  const levelOf = (id: number) => Math.max(0,
    ...village.entries.filter(entry => entry.data === id).map(projectedLevel));
  const townHall = levelOf(TOWN_HALL);
  const heroHall = levelOf(HERO_HALL);
  const hasShrine = levelOf(GUARDIAN_SHRINE) > 0;
  const candidates = new Map<string, Suggestion>();

  for (const entry of village.entries) {
    const item = catalog[entry.data];
    if (!item || entry.data === TOWN_HALL || item.type === "Helper"
        || (entry.timer && village.timestamp + entry.timer > now)
        || (item.category === "guardian" && townHall >= 19 && !hasShrine)) continue;

    const level = projectedLevel(entry) + 1;
    const tier = item.levels[level];
    if (!tier || !item.resource) continue;
    const [cost, seconds, requiredTownHall, requiredHeroHall] = tier;
    if (requiredTownHall > townHall || requiredHeroHall > heroHall) continue;
    candidates.set(`${entry.data}:${level}`, {
      name: item.name, level, cost, seconds, resource: item.resource, type: item.type,
    });
  }

  // Rotate categories across recommendations, with longer upgrades first within a category.
  const ordered = [...candidates.values()].sort((left, right) =>
    right.seconds - left.seconds || left.name.localeCompare(right.name) || left.level - right.level);
  const suggestions: Suggestion[] = [];
  for (const type of categoryPriority) {
    const choice = ordered.find(candidate => candidate.type === type);
    if (choice) suggestions.push(choice);
  }
  return {
    townHall,
    builders,
    freeBuilders: Math.max(0, builders - active.length),
    active,
    suggestions: suggestions.slice(0, 3),
  };
}

const number = new Intl.NumberFormat("en-US");
const localDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tbilisi", dateStyle: "medium", timeStyle: "short",
});

export function describePlan(village: Village, now = Math.floor(Date.now() / 1_000)): string {
  const result = plan(village, now);
  const lines = [`TH${result.townHall} · ${result.freeBuilders} of ${result.builders} builders estimated free`];
  const next = result.active[0];
  if (next) lines.push(`Next finish: ${next.name} → L${next.level}, ${localDate.format(next.endsAt * 1_000)} Tbilisi time`);
  if (result.suggestions.length) {
    lines.push("", "Suggested upgrades (base prices)");
    for (const option of result.suggestions) {
      lines.push(`• ${option.name} → L${option.level} · ${number.format(option.cost)} ${option.resource}`);
    }
  }
  lines.push("", "Based on your last export. Check loot in-game and send a fresh export after starting upgrades or speeding them up.");
  return lines.join("\n");
}
