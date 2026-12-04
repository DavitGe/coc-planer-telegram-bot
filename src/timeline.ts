import rawRules from "../data/timeline-rules.json" with { type: "json" };
import { catalog, plan, type Village } from "./planner.ts";

const unlocks: Record<string, number[][]> = rawRules.unlocks;
const merges: Record<string, (number | boolean)[][] | undefined> = rawRules.merges;
const townHall = 1000001;
const heroHall = 1000071;
const guardianShrine = 1000105;
const day = 86_400;
export type Job = { id: number; copy: number; level: number; lane: number; start: number };
export type Schedule = { boost: number; jobs: Job[]; revision: number };
export const emptySchedule: Schedule = { boost: 0, jobs: [], revision: 0 };

export function jobKey({ id, copy, level }: Pick<Job, "id" | "copy" | "level">) {
  return `${id}:${copy}:${level}`;
}

export function readSchedule(value: unknown): Schedule {
  if (!value || typeof value !== "object") throw new Error("Invalid timeline.");
  const { boost, jobs, revision } = value as Schedule;
  if (![0, 10, 15, 20].includes(boost) || !Array.isArray(jobs) || jobs.length > 500
      || !Number.isSafeInteger(revision) || revision < 0) throw new Error("Invalid timeline.");
  const cleanJobs = jobs.map(job => {
    if (!job || ![job.id, job.copy, job.level, job.lane, job.start].every(Number.isSafeInteger)
        || !catalog[job.id]?.levels[job.level] || job.copy < 1 || job.copy > 40
        || job.lane < 1 || job.lane > 6 || job.start < 1_500_000_000
        || job.start > Math.floor(Date.now() / 1_000) + 365 * 3 * day) {
      throw new Error("A planned upgrade has an invalid building, builder, or start time.");
    }
    return { id: job.id, copy: job.copy, level: job.level, lane: job.lane, start: job.start };
  });
  if (new Set(cleanJobs.map(jobKey)).size !== cleanJobs.length) {
    throw new Error("An upgrade appears more than once.");
  }
  return { boost, jobs: cleanJobs, revision };
}

function allowedCopies(id: number, hall: number) {
  return Object.entries(unlocks).reduce((total, [level, entries]) => {
    if (Number(level) > hall) return total;
    return total + entries.filter(row => row[0] === id).reduce((sum, row) => sum + row[1], 0);
  }, 0);
}

type Copy = { copy: number; level: number; endsAt: number; gearedUp: boolean };
type Planned = Job & { end: number; issues: string[]; cost: number };
type Timing = { fixedUntil: number; after: Set<string> };

export function timeline(village: Village, schedule: Schedule, now = Math.floor(Date.now() / 1_000),
  includeOptions = true, timing?: Map<string, Timing>) {
  const summary = plan(village, now);
  const instances = new Map<number, Copy[]>();
  for (const entry of [...village.entries].sort((a, b) => a.lvl - b.lvl || a.timer - b.timer)) {
    if (!catalog[entry.data]?.levels || catalog[entry.data].type === "Wall") continue;
    const copies = instances.get(entry.data) ?? [];
    for (let i = 0; i < entry.count; i++) {
      copies.push({ copy: copies.length + 1, level: entry.lvl + Number(entry.timer > 0),
        endsAt: entry.timer ? village.timestamp + entry.timer : village.timestamp, gearedUp: Boolean(entry.gearedUp) });
    }
    instances.set(entry.data, copies);
  }

  function mergeSources(id: number, level: number) {
    return (merges[`${id}:${level}`] ?? []).map(([source, required, geared]) =>
      [Number(source), Number(required), Boolean(geared)] as const);
  }
  const alreadyConsumed = new Map<number, number>();
  for (const [key, sources] of Object.entries(merges)) {
    const [target, level] = key.split(":").map(Number);
    const merged = (instances.get(target) ?? []).filter(copy => copy.level >= level).length;
    for (const [source] of sources ?? []) {
      const id = Number(source);
      alreadyConsumed.set(id, (alreadyConsumed.get(id) ?? 0) + merged);
    }
  }
  const consumedCopies = (id: number) => alreadyConsumed.get(id) ?? 0;

  const boost = (100 - schedule.boost) / 100;
  const jobs: Planned[] = [...schedule.jobs].sort((a, b) => a.start - b.start || a.id - b.id || a.level - b.level).map(job => {
    const [cost, seconds] = catalog[job.id].levels[job.level]!;
    return { ...job, end: job.start + Math.ceil(seconds * boost), cost: Math.ceil(cost * boost), issues: [] };
  });
  const reserved: Planned[] = [];
  const consumed = new Map<string, number>();
  const allCopies = (id: number) => Math.max(instances.get(id)?.length ?? 0, allowedCopies(id, 19) - consumedCopies(id));
  function projectedLevel(id: number, copy: number, before: number) {
    const current = instances.get(id)?.[copy - 1];
    const fromExport = current ? current.level - Number(current.endsAt > before) : 0;
    const earlier = reserved.filter(job => job.id === id && job.copy === copy && job.end <= before && job.issues.length === 0);
    return Math.max(fromExport, ...earlier.map(job => job.level));
  }

  const active = summary.active.map((upgrade, index) => ({ ...upgrade, lane: index + 1, start: village.timestamp }));
  for (const job of jobs) {
    const [,, requiredTownHall, requiredHeroHall] = catalog[job.id].levels[job.level]!;
    const hall = projectedLevel(townHall, 1, job.start);
    if (job.start < now) job.issues.push("Start time has passed");
    if (job.lane > summary.builders) job.issues.push("Builder is unavailable");
    if (hall < requiredTownHall) job.issues.push(`Requires Town Hall ${requiredTownHall}`);
    if (projectedLevel(heroHall, 1, job.start) < requiredHeroHall) job.issues.push(`Requires Hero Hall ${requiredHeroHall}`);
    if (catalog[job.id].category === "guardian" && hall >= 19 && !projectedLevel(guardianShrine, 1, job.start)) {
      job.issues.push("Place the Guardian Shrine first");
    }
    const instance = instances.get(job.id)?.[job.copy - 1];
    if (!instance && job.copy > allowedCopies(job.id, hall) - consumedCopies(job.id)) {
      job.issues.push("This building slot is locked");
    }
    if ((consumed.get(`${job.id}:${job.copy}`) ?? Infinity) <= job.start) {
      job.issues.push("This building was used in a planned merge");
    }
    if (instance && instance.endsAt > job.start) job.issues.push("This building is already upgrading");
    if (projectedLevel(job.id, job.copy, job.start) !== job.level - 1) {
      job.issues.push(`Requires this building at level ${job.level - 1}`);
    }

    const dependencies: Timing | undefined = timing && { fixedUntil: instance?.endsAt ?? 0, after: new Set() };
    function recordRequirement(id: number, copy: number, level: number) {
      if (!dependencies || level <= 0) return;
      const imported = instances.get(id)?.[copy - 1];
      if (imported && imported.level >= level && imported.endsAt <= job.start) {
        dependencies.fixedUntil = Math.max(dependencies.fixedUntil, imported.endsAt);
      } else {
        const predecessor = reserved.find(task => task.id === id && task.copy === copy
          && task.level === level && task.end <= job.start && task.issues.length === 0);
        if (predecessor) dependencies.after.add(jobKey(predecessor));
      }
    }
    if (dependencies) {
      recordRequirement(job.id, job.copy, job.level - 1);
      recordRequirement(townHall, 1, requiredTownHall);
      recordRequirement(heroHall, 1, requiredHeroHall);
      if (catalog[job.id].category === "guardian" && hall >= 19) recordRequirement(guardianShrine, 1, 1);
      timing?.set(jobKey(job), dependencies);
    }

    if (job.end > job.start) {
      if (active.some(item => item.lane === job.lane && item.endsAt > job.start)) job.issues.push("Builder is already busy");
      for (const previous of reserved) {
        if (previous.end <= job.start || previous.end === previous.start) continue;
        if (previous.lane === job.lane) {
          job.issues.push("Builder timeline overlaps");
          if (!previous.issues.includes("Builder timeline overlaps")) previous.issues.push("Builder timeline overlaps");
        } else if (previous.id === job.id && previous.copy === job.copy) {
          job.issues.push("Building timeline overlaps");
        }
      }
    }
    const used: string[] = [];
    for (const [source, level, geared] of mergeSources(job.id, job.level)) {
      const copy = Array.from({ length: allCopies(source) }, (_, index) => index + 1).find(number => {
        const key = `${source}:${number}`;
        return !used.includes(key) && !consumed.has(key)
          && Boolean(instances.get(source)?.[number - 1]?.gearedUp) === Boolean(geared)
          && projectedLevel(source, number, job.start) >= level
          && !reserved.some(task => task.id === source && task.copy === number && task.end > job.start);
      });
      if (!copy) job.issues.push(`Merge requires ${catalog[source]?.name ?? "source building"} level ${level}${geared ? " (geared up)" : ""}`);
      else {
        used.push(`${source}:${copy}`);
        recordRequirement(source, copy, level);
      }
    }
    job.issues = [...new Set(job.issues)];
    if (job.issues.length === 0) {
      for (const key of used) consumed.set(key, job.start);
    }
    reserved.push(job);
  }

  if (!includeOptions) return { jobs, active, options: [], builders: summary.builders, catalog };

  const booked = new Set(jobs.map(jobKey));
  const options = Object.entries(catalog).flatMap(([key, item]) => {
    if (["Wall", "Helper", "Worker2"].includes(item.type)) return [];
    const id = Number(key);
    return Array.from({ length: allCopies(id) }, (_, index) => {
      const copy = index + 1;
      const current = instances.get(id)?.[index];
      const level = current?.level ?? 0;
      if (consumed.has(`${id}:${copy}`)) return null;
      const options = Object.entries(item.levels).filter(([target]) => Number(target) > level
        && !booked.has(jobKey({ id, copy, level: Number(target) })))
        .map(([target, tier]) => ({ level: Number(target), cost: Math.ceil(tier![0] * boost),
          seconds: Math.ceil(tier![1] * boost), requiredTownHall: tier![2], requiredHeroHall: tier![3] }));
      if (!options.length) return null;
      return { id, copy, total: allCopies(id), name: item.name, type: item.type, resource: item.resource, options,
        available: options[0].level === level + 1 && (current?.endsAt ?? 0) <= now
          && summary.townHall >= options[0].requiredTownHall
          && projectedLevel(heroHall, 1, now) >= options[0].requiredHeroHall
          && (Boolean(current) || copy <= allowedCopies(id, summary.townHall) - consumedCopies(id))
          && mergeSources(id, options[0].level).length === 0 };
    }).flatMap(entry => entry ? [entry] : []);
  }).sort((a, b) => a.name.localeCompare(b.name) || a.copy - b.copy);
  return { jobs, active, options, builders: summary.builders, catalog };
}

export function reflowBoost(village: Village, schedule: Schedule, boost: number, now = Math.floor(Date.now() / 1_000)): Schedule {
  if (schedule.boost === boost) return schedule;
  const requirements = new Map<string, Timing>();
  const { jobs, active } = timeline(village, schedule, now, false, requirements);
  const builderEnd = new Map(active.map(job => [job.lane, job.endsAt]));
  const previousFinish = new Map(jobs.map(job => [jobKey(job), job.end]));
  const finish = new Map<string, number>();
  const updated = jobs.map(job => {
    const key = jobKey(job);
    const requirement = requirements.get(key);
    const laneEnd = builderEnd.get(job.lane);
    const dependencies = [...(requirement?.after ?? [])];
    // Keep an idle lane's first start unless it was scheduled directly after a prerequisite.
    const followsDependency = dependencies.some(earlier => previousFinish.get(earlier) === job.start);
    const anchor = laneEnd ?? (followsDependency ? now : job.start);
    const start = job.start < now ? job.start : Math.max(now, anchor,
      requirement?.fixedUntil ?? 0, ...dependencies.map(earlier => finish.get(earlier) ?? 0));
    const [, seconds] = catalog[job.id].levels[job.level]!;
    const end = start + Math.ceil(seconds * ((100 - boost) / 100));
    builderEnd.set(job.lane, Math.max(laneEnd ?? 0, end));
    finish.set(key, end);
    return { id: job.id, copy: job.copy, level: job.level, lane: job.lane, start };
  });
  return { ...schedule, boost, jobs: updated };
}

export function queueUpgrade(village: Village, schedule: Schedule, selection: unknown, now = Math.floor(Date.now() / 1_000)) {
  if (!selection || typeof selection !== "object") throw new Error("Choose an upgrade first.");
  const { id, copy, level, lane: selectedLane } = selection as Pick<Job, "id" | "copy" | "level"> & { lane?: number };
  const upgrade = { id, copy, level };
  readSchedule({ ...schedule, jobs: [...schedule.jobs, { ...upgrade, lane: 1, start: now }] });
  const existing = timeline(village, schedule, now, false);
  if (!existing.builders) throw new Error("The latest export doesn’t contain a usable builder.");

  const lanes = Array.from({ length: Math.min(6, existing.builders) }, (_, index) => {
    const lane = index + 1;
    const tail = Math.max(now,
      ...existing.active.filter(job => job.lane === lane).map(job => job.endsAt),
      ...existing.jobs.filter(job => job.lane === lane).map(job => job.end));
    return { lane, tail };
  }).sort((a, b) => a.tail - b.tail || a.lane - b.lane);
  const builder = selectedLane === undefined ? lanes[0] : lanes.find(({ lane }) => lane === selectedLane);
  if (!builder) throw new Error("Choose a builder from your latest village export.");
  const { lane, tail } = builder;
  // Eligibility can change when the same building, an unlock, or a merge source finishes.
  const dependencies = new Set([id, townHall, heroHall, guardianShrine,
    ...(merges[`${id}:${level}`] ?? []).map(([source]) => Number(source))]);
  const starts = [...new Set([tail, ...existing.active.map(job => job.endsAt),
    ...existing.jobs.filter(job => dependencies.has(job.id)).map(job => job.end)])]
    .filter(start => start >= tail).sort((a, b) => a - b);
  let issues: string[] = [];
  for (const start of starts) {
    const job = { ...upgrade, lane, start };
    const updated = { ...schedule, jobs: [...schedule.jobs, job] };
    const evaluated = timeline(village, updated, now, false).jobs.find(task => jobKey(task) === jobKey(job))!;
    if (!evaluated.issues.length) return job;
    issues = evaluated.issues;
  }
  throw new Error(issues.length ? `Can’t queue this upgrade yet. ${issues.join(". ")}.` : "No builder can queue this upgrade.");
}
