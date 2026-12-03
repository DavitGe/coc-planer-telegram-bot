import { registerServices } from "../src/setup.ts";

try {
  const username = await registerServices();
  console.log(`Webhook and five-minute schedule registered for @${username}.`);
} catch {
  console.error("Setup failed. Check the deployed HTTPS URL, the Telegram credentials, and the QStash token and signing keys.");
  process.exitCode = 1;
}
