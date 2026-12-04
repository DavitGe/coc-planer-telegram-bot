import type { Village } from "./planner.ts";
import { emptySchedule, timeline, type Schedule } from "./timeline.ts";

const timeZone = "Asia/Tbilisi";
const localTime = new Intl.DateTimeFormat("en-GB", {
  timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
});
const shortDate = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const amount = new Intl.NumberFormat("en-US");

function calendarTime(seconds: number) {
  const parts = Object.fromEntries(localTime.formatToParts(seconds * 1_000).map(part => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    calendarDay: Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)),
  };
}

export function dueLootDay(now: number, lastSent?: string): string | undefined {
  const { date, hour } = calendarTime(now);
  return hour >= 13 && date !== lastSent ? date : undefined;
}

export function describeLoot(village: Village, schedule: Schedule = emptySchedule, now: number): string {
  const today = calendarTime(now);
  const tomorrow = today.calendarDay + 86_400_000;
  const { catalog, jobs } = timeline(village, schedule, now, false);
  const lines = ["Loot Planner"];
  let flagged = 0;

  for (const [label, date] of [["Today", today.calendarDay], ["Tomorrow", tomorrow]] as const) {
    const day = new Date(date).toISOString().slice(0, 10);
    const starts = jobs.filter(job => calendarTime(job.start).date === day);
    const totals = new Map<string, number>();
    for (const job of starts) {
      const { resource } = catalog[job.id];
      if (job.cost > 0) totals.set(resource, (totals.get(resource) ?? 0) + job.cost);
      if (job.issues.some(issue => issue !== "Start time has passed")) flagged++;
    }

    lines.push("", `${label} · ${shortDate.format(date)}`);
    if (!starts.length) {
      lines.push("No upgrades scheduled.");
    } else {
      lines.push(`${starts.length} planned ${starts.length === 1 ? "start" : "starts"}`);
      for (const [resource, total] of totals) lines.push(`• ${amount.format(total)} ${resource}`);
      if (!totals.size) lines.push("No loot needed.");
    }
  }

  if (flagged) lines.push("", `${flagged} planned ${flagged === 1 ? "upgrade needs" : "upgrades need"} review in the timeline.`);
  lines.push("", `Planned costs with ${schedule.boost}% Builder Boost. Your current loot balance isn’t included.`);
  return lines.join("\n");
}
