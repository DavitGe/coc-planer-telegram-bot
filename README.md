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

1. Deploy this folder to Vercel Hobby as a Node.js 24 project. The production HTTPS URL must be reachable by Telegram and Upstash.
2. Create an Upstash Redis database and enable QStash. Fill in the variables listed in `.env.example` in Vercel, except `QSTASH_TOKEN` which is only needed for local setup. Set `PLANNER_URL` to the stable production URL. Use the rotated Telegram token. For the webhook secret and pairing code, generate two different random strings by running `node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))"` twice.
3. Redeploy with the variables. Put `PLANNER_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_PAIRING_CODE`, and `QSTASH_TOKEN` in local `.env.local` and run `npm run setup`. This registers the webhook and creates a five-minute schedule. Re-running setup uses the same schedule ID.
4. Open a private chat with `@cocPlannerBot`, send `/start <your pairing code>`, then send your village export. Check the reply and confirm the first scheduled request in the QStash console.

The database holds one owner chat, its latest normalized village, and the reminder state. Use a dedicated Redis database per deployment.

Upgrade data comes from [ClashKing Assets](https://github.com/ClashKingInc/ClashKingAssets/tree/6da8ce864afe2b4510d3342e1c7374e48d7f5a49/assets/static_data). This is an unofficial fan project.
