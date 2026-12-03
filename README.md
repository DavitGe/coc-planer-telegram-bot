# Clash of Clans Telegram planner

A private, single-village bot for `@cocPlannerBot`. Send an in-game village export as a JSON or text file, or paste the JSON if it fits in a Telegram message. Use `/plan` to see projected builder availability and a shortlist of Home Village upgrades at base prices.

The bot uses the export timestamp and remaining timers for estimated finishes. A reminder includes upgrades that were underway in the latest export and have since reached their expected end time. Send a fresh export after you start or accelerate an upgrade. The shortlist rotates through army, hero, and defense categories when available and favors longer upgrades within each category. Prices exclude discounts and depend on having enough loot. Only existing Home Village items are suggested. Times are shown in Asia/Tbilisi.

## Local checks

```sh
npm ci
npm run check
npm test
npm run preview -- path/to/village.json
```

## Vercel and Upstash

1. Deploy this folder to Vercel Hobby as a Node.js 24 project. The production HTTPS URL must be reachable by Telegram and Upstash. Opening it in a browser shows a short status message. The bot runs in Telegram.
2. Create an Upstash Redis database and enable QStash. In Vercel, open **Settings → Environment Variables** and select **Production** for each variable below.
3. Redeploy with the variables. Put `PLANNER_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_PAIRING_CODE`, and `QSTASH_TOKEN` in local `.env.local` and run `npm run setup`. This registers the webhook and creates a five-minute schedule. Re-running setup uses the same schedule ID.
4. Open a private chat with `@cocPlannerBot`, send `/start <your pairing code>`, then send your village export. Check the reply and confirm the first scheduled request in the QStash console.

| Vercel variable | Value |
| --- | --- |
| `PLANNER_URL` | The stable production HTTPS domain, such as `https://your-project.vercel.app` |
| `TELEGRAM_BOT_TOKEN` | The rotated bot token from BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | A random string used to authenticate Telegram webhooks |
| `TELEGRAM_PAIRING_CODE` | A different random string used once to connect your private chat |
| `UPSTASH_REDIS_REST_URL` | The REST URL shown in the Upstash Redis database |
| `UPSTASH_REDIS_REST_TOKEN` | The read/write REST token for the same Redis database |
| `QSTASH_CURRENT_SIGNING_KEY` | The current signing key from Upstash QStash |
| `QSTASH_NEXT_SIGNING_KEY` | The next signing key from the same QStash region |

Run `node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))"` twice to make separate values for the webhook secret and pairing code. `QSTASH_TOKEN` is the QStash API token used locally by the setup script.

The database holds one owner chat, its latest normalized village, and the reminder state. Use a dedicated Redis database per deployment.

Upgrade data comes from [ClashKing Assets](https://github.com/ClashKingInc/ClashKingAssets/tree/6da8ce864afe2b4510d3342e1c7374e48d7f5a49/assets/static_data). This is an unofficial fan project.
