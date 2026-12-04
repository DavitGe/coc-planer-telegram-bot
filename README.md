# Clash of Clans Telegram planner

A private, single-village website and Telegram bot for `@cocPlannerBot`. Sign in with your pairing code to import an in-game export, review the upgrade plan, and activate reminders from the website. You can also send an export to the bot and view the plan with `/plan`.

The builder timeline saves a manual plan across sessions. **Schedule upgrade** lets you choose a builder and adds the upgrade after that builder’s last job, once its prerequisites are met. Drag onto a card to start at its finish time, or drag onto an empty slot to pick a date. Click an existing card to set an exact start time, move it with a keyboard or on mobile, or remove it. Filter the Home Village catalog by category, currency, search, or current availability. Review highlighted overlaps and unmet level or merge requirements before starting work in-game. Imported timers appear as fixed reservations assigned to lanes for display.

The 0%, 10%, 15%, and 20% Builder Boost settings recalculate planned costs and durations as a scenario. Changing the boost closes gaps in each builder's queue while preserving its order and respecting imported timers and scheduled prerequisites. The selected rate applies to the whole plan, including starts after the current season. Builder completion reminders use the timers in your latest export. At 1:00 PM Tbilisi time, Telegram also sends a Loot Planner message showing today's and tomorrow's planned spend by resource from the saved timeline and selected boost. The total doesn’t subtract your in-game loot balance. The timeline covers Home Village buildings, traps, heroes, and guardians. Lab research, walls, equipment, and Builder Base are outside the timeline.

Gold Pass dates use the December 2026 [Supercell announcement](https://supercell.com/en/games/clashofclans/blog/news/the-winter-hunt-has-begun/) and otherwise show a labeled monthly estimate. Set the optional Production `COC_API_TOKEN` to use the [Clash of Clans API](https://developer.clashofclans.com/#/documentation) for exact current season timestamps whenever the server can reach it with that token. The season endpoint returns dates, and the builder boost remains a manual selection.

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
