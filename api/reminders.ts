import { Receiver } from "@upstash/qstash";
import { activeUpgrades, describePlan } from "../src/planner.ts";
import { describeLoot, dueLootDay } from "../src/loot.ts";
import { env, exclusively, loadState, saveState, sendMessage } from "../src/services.ts";

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const receiver = new Receiver({
      currentSigningKey: env("QSTASH_CURRENT_SIGNING_KEY"),
      nextSigningKey: env("QSTASH_NEXT_SIGNING_KEY"),
    });
    try {
      await receiver.verify({
        signature: request.headers.get("upstash-signature") ?? "",
        body: await request.text(),
        url: new URL("/api/reminders", env("PLANNER_URL")).href,
      });
    } catch {
      return new Response(null, { status: 401 });
    }

    return exclusively(async () => {
      const state = await loadState();
      if (!state?.village || !state.chatId) return new Response("OK");
      const now = Math.floor(Date.now() / 1_000);
      const sent = new Set(state.sent);
      const due = activeUpgrades(state.village).filter(upgrade => upgrade.endsAt <= now && !sent.has(upgrade.key));
      const lootDay = dueLootDay(now, state.lootSentDay);

      if (due.length) {
        const finished = due.map(upgrade => `• ${upgrade.name} → L${upgrade.level}`);
        await sendMessage(state.chatId, [
          "These upgrades are expected to be finished",
          ...finished,
          "",
          describePlan(state.village, now),
        ].join("\n"));
        state.sent = [...state.sent, ...due.map(upgrade => upgrade.key)];
        await saveState(state);
      }

      if (lootDay) {
        await sendMessage(state.chatId, describeLoot(state.village, state.schedule, now));
        state.lootSentDay = lootDay;
        await saveState(state);
      }
      return new Response("OK");
    });
  },
};
