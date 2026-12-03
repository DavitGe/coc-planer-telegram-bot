import { Receiver } from "@upstash/qstash";
import { activeUpgrades, describePlan } from "../src/planner.ts";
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
      if (!due.length) return new Response("OK");

      const finished = due.map(upgrade => `• ${upgrade.name} → L${upgrade.level}`);
      await sendMessage(state.chatId, [
        "These upgrades are expected to be finished",
        ...finished,
        "",
        describePlan(state.village, now),
      ].join("\n"));
      await saveState({ ...state, sent: [...state.sent, ...due.map(upgrade => upgrade.key)] });
      return new Response("OK");
    });
  },
};
