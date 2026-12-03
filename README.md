# Clash of Clans Telegram planner

A private, single-village website and Telegram bot for `@cocPlannerBot`. Sign in with your pairing code to import an in-game export, review the upgrade plan, and activate reminders from the website. You can also send an export to the bot and view the plan with `/plan`.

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
2. Create an Upstash Redis database and enable QStash. In Vercel, open **Settings → Environment Variables** and select **Production** for each variable below.
3. Redeploy with the variables. Open the planner URL, sign in with your pairing code, and choose **Activate reminders** to register the Telegram webhook and the five-minute schedule.
4. Import a fresh export on the website. Open a private chat with `@cocPlannerBot` and send `/start <your pairing code>` to connect it. Return to the planner, choose **Check connection**, and send a test message.

| Vercel variable | Value |
| --- | --- |
| `PLANNER_URL` | The stable production HTTPS domain, such as `https://your-project.vercel.app` |
| `TELEGRAM_BOT_TOKEN` | The rotated bot token from BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | A random string used to authenticate Telegram webhooks |
| `TELEGRAM_PAIRING_CODE` | A different random string used to sign in and connect your private chat |
| `UPSTASH_REDIS_REST_URL` | The REST URL shown in the Upstash Redis database |
| `UPSTASH_REDIS_REST_TOKEN` | The read/write REST token for the same Redis database |
| `QSTASH_CURRENT_SIGNING_KEY` | The current signing key from Upstash QStash |
| `QSTASH_NEXT_SIGNING_KEY` | The next signing key from the same QStash region |
| `QSTASH_TOKEN` | The QStash API token from the same region |
| `QSTASH_URL` | The QStash URL for your region. Optional for EU. |

Run `node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))"` twice to make separate values for the webhook secret and pairing code.

The database holds one owner chat, its latest normalized village, and the reminder state. Use a dedicated Redis database per deployment.

Upgrade data comes from [ClashKing Assets](https://github.com/ClashKingInc/ClashKingAssets/tree/6da8ce864afe2b4510d3342e1c7374e48d7f5a49/assets/static_data). This is an unofficial fan project.
