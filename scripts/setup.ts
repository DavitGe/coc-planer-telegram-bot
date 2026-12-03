import { Client } from "@upstash/qstash";
import { env, telegram } from "../src/services.ts";

try {
  const url = new URL(env("PLANNER_URL"));
  if (url.protocol !== "https:") throw new Error();
  const webhookSecret = env("TELEGRAM_WEBHOOK_SECRET");
  const pairingCode = env("TELEGRAM_PAIRING_CODE");
  if (!/^[\w-]{32,256}$/.test(webhookSecret) || !/^[\w-]{32,64}$/.test(pairingCode)
      || webhookSecret === pairingCode) throw new Error();
  const client = new Client({ token: env("QSTASH_TOKEN") });
  const bot = await telegram<{ username: string }>("getMe", {});
  if (bot.username.toLowerCase() !== "cocplannerbot") throw new Error();

  await telegram("setWebhook", {
    url: new URL("/api/telegram", url),
    secret_token: webhookSecret,
    allowed_updates: ["message"],
  });
  await client.schedules.create({
    destination: new URL("/api/reminders", url).href,
    scheduleId: "coc-planner-reminders",
    cron: "*/5 * * * *",
    body: "{}",
  });
  console.log(`Webhook and five-minute schedule registered for @${bot.username}.`);
} catch {
  console.error("Setup failed. Check the deployed HTTPS URL, the secret formats, the rotated token for @cocPlannerBot, and the QStash token.");
  process.exitCode = 1;
}
