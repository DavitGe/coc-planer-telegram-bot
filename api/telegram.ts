import { activeUpgrades, describePlan, parseVillage, type Village } from "../src/planner.ts";
import { downloadExport, env, exclusively, loadState, matches, saveState, sendMessage } from "../src/services.ts";

type Message = {
  chat: { id: number; type: string };
  text?: string;
  document?: { file_id: string; file_size?: number };
};

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    if (!matches(request.headers.get("x-telegram-bot-api-secret-token"), env("TELEGRAM_WEBHOOK_SECRET"))) {
      return new Response(null, { status: 401 });
    }
    const { message } = await request.json() as { message?: Message };
    if (message?.chat.type !== "private") return new Response("OK");
    const chatId = message.chat.id;
    const input = message.text?.trim() ?? "";

    return exclusively(async () => {
      const state = await loadState();
      if (!state) {
        const code = input.match(/^\/start\s+([\w-]+)$/)?.[1];
        if (matches(code, env("TELEGRAM_PAIRING_CODE"))) {
          await saveState({ chatId, sent: [] });
          await sendMessage(chatId, "Planner connected. Send your in-game village JSON as text or a file.");
        }
        return new Response("OK");
      }
      if (state.chatId !== chatId) return new Response("OK");

      let reply = "Send your latest in-game village export as JSON or use /plan.";
      if (input === "/plan" && state.village) reply = describePlan(state.village);
      if (message.document || input.startsWith("{")) {
        let village: Village | undefined;
        try {
          if ((message.document?.file_size ?? 0) > 262_144) throw new Error("Export is too large");
          const raw = message.document ? await downloadExport(message.document.file_id) : input;
          village = parseVillage(raw);
        } catch {
          reply = "I couldn’t read that export. Copy it again from Clash of Clans and send the full JSON or a text file.";
        }
        if (village && state.village && village.tag !== state.village.tag) {
          reply = "This planner is linked to the player in your first import.";
        } else if (village && state.village && village.timestamp <= state.village.timestamp) {
          reply = "I already have an export at least this recent. Use /plan to see it.";
        } else if (village) {
          // Imports seed ongoing reminders. Past finishes are visible in the projected plan.
          const cutoff = Math.floor(Date.now() / 1_000);
          const sent = activeUpgrades(village).filter(upgrade => upgrade.endsAt <= cutoff).map(upgrade => upgrade.key);
          await saveState({ chatId, village, sent });
          reply = describePlan(village);
        }
      }
      await sendMessage(chatId, reply);
      return new Response("OK");
    });
  },
};
