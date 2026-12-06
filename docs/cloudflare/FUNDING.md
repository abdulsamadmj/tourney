# Funding: public fund page with WhatsApp claims and Telegram confirmation

A tournament can collect contributions over UPI and show them on a public page, `/t/<slug>/fund`:
a big progress bar towards the goal, how to pay (UPI QR + ID, WhatsApp number for proof), and every
confirmed payment with its UTR masked to the last 4 digits and a "Verified" badge.

```
Donor pays the UPI ID, sends screenshot + UTR to the tournament's WhatsApp Business number
  │  WhatsApp Cloud API webhook  →  POST /api/webhooks/whatsapp  (X-Hub-Signature-256 checked)
  ▼
Worker: reads the 12-digit UTR and amount, saves the screenshot to R2 under private/,
        refuses a UTR another claim already holds, creates a 'pending' donation
  │  Telegram Bot API
  ▼
Organiser's Telegram: the claim with the screenshot and [✅ Confirm] [❌ Reject]
  │  checks the credit in their own bank / UPI app, taps a button (or uses Admin → Funding)
  ▼
Only confirmed donations count; the donor gets a WhatsApp "received, thank you" reply
```

Nothing is counted automatically: a UTR or a screenshot proves nothing until someone has seen the
money arrive. Code: `worker/routes/funding.ts`, `worker/funding/messaging.ts`,
`src/lib/funding/parse.ts`, `src/features/funding/`. Tables: `migrations/0012_funding.sql`.

## Privacy

- Public: the donor's chosen name (default: WhatsApp profile first name + last initial; donors can
  send `name: ...` or `anonymous`), amount, masked UTR, verification time.
- Organisers only (Admin → Funding, Telegram): phone number, full UTR, message, screenshot.
- Screenshots are stored at `private/funding/<tournament>/<uuid>.<ext>` in R2. `/media/*` refuses
  every `private/` key; they are served only by
  `GET /api/tournaments/:id/funding/donations/:donationId/screenshot` to owners and co-admins.

## One-time platform setup

### 1. Database

```
npm run db:migrate          # applies 0012_funding.sql to the remote D1
```

### 2. Telegram bot

1. In Telegram, talk to **@BotFather** → `/newbot` → copy the token and the bot's username.
2. Set the secrets (`TG_WEBHOOK_SECRET`: any 32+ random letters/digits, e.g. `openssl rand -hex 24`):
   ```
   npx wrangler secret put TG_BOT_TOKEN
   npx wrangler secret put TG_WEBHOOK_SECRET
   npx wrangler secret put TG_BOT_USERNAME     # without the @
   ```
3. Point the bot at the Worker:
   ```
   curl "https://api.telegram.org/bot<TG_BOT_TOKEN>/setWebhook" \
     -d url=https://tourney.samadmj4.workers.dev/api/webhooks/telegram \
     -d secret_token=<TG_WEBHOOK_SECRET> \
     -d 'allowed_updates=["message","callback_query"]'
   ```

### 3. WhatsApp Cloud API

The number must be on the Cloud API. A number already using the **WhatsApp Business app** can join
through *Coexistence* (Embedded Signup by a Tech Provider / Solution Partner, app 2.24.17+) and keep
using the phone app; a plain personal WhatsApp account cannot.

1. Meta developer app with the WhatsApp product, connected to your business portfolio; the number
   onboarded. Note its **Phone number ID** (WhatsApp Manager → API setup).
2. A **System User** token with `whatsapp_business_messaging` and `whatsapp_business_management`
   (Business Settings → System users), and the app's **App secret** (App settings → Basic).
3. Secrets (`WA_VERIFY_TOKEN`: any random string you choose):
   ```
   npx wrangler secret put WA_ACCESS_TOKEN
   npx wrangler secret put WA_APP_SECRET
   npx wrangler secret put WA_VERIFY_TOKEN
   ```
4. Webhook: callback URL `https://tourney.samadmj4.workers.dev/api/webhooks/whatsapp`, verify token
   = `WA_VERIFY_TOKEN`, subscribe the **messages** field, and subscribe the WhatsApp Business Account
   to the app. Meta's WhatsApp Business Tools MCP (`whatsapp_biz_configure_webhooks`,
   `whatsapp_biz_subscribe_webhook`) can do this from Claude Code.

### 3b. Or: the local read-only listener (no Meta app)

Instead of the Cloud API, `tools/wa-listener` links to the organiser's WhatsApp (Business app or
personal) as a linked device, like WhatsApp Web, and posts possible claims to
`POST /api/webhooks/bridge`. The phone keeps working normally.

- Read-only: it sends no messages, no read receipts and no "online" presence, so the phone keeps
  its notifications. Donors get no automatic thank-you on this path.
- Only direct messages with a 12-digit UTR or an image / PDF leave the machine.
- Unofficial (Baileys): against WhatsApp's terms, with a small risk of the number being restricted.
- The machine must be on; messages that arrive while it is off are picked up when it reconnects.
- Claims go to the tournament whose **WhatsApp number for proofs** (Admin → Funding) is the
  linked account's number.

```
npx wrangler secret put WA_BRIDGE_TOKEN        # random, e.g. openssl rand -hex 32
cd tools/wa-listener && npm install
# %USERPROFILE%\.spacebar-wa\config.json:
#   { "workerUrl": "https://tourney.samadmj4.workers.dev", "token": "<WA_BRIDGE_TOKEN>" }
npm start                                       # scan qr.png: WhatsApp > Linked devices > Link a device
```

Unlink from the phone (Linked devices) or delete `%USERPROFILE%\.spacebar-wa\auth` to stop it.

### 4. Deploy

```
npm run cf:deploy
```

## Per tournament (Admin → Funding)

1. Goal, UPI ID, payee name, the WhatsApp number shown to donors, and the **WhatsApp phone number
   ID** (routes incoming claims to this tournament; one number per tournament).
2. Telegram: **Make a link** → open it → **Start**. That chat now gets the claims.
3. Tick **Collect contributions** and save. Share `/t/<slug>/fund`.

## Handling claims

- A message counts as a claim when it has a 12-digit number or an image / PDF. Other chats on the
  number are ignored. A screenshot and a UTR sent as two messages within 30 minutes join one claim.
- Reply to a Telegram claim to fix it: `500` (amount), `utr 123456789012`, `name Rahul K`.
- Confirm needs an amount. A claim whose UTR another claim already holds is marked ⚠️ duplicate.
- Confirmed or rejected by mistake: **Reopen** (Telegram or admin page).
- The WhatsApp thank-you only goes out within 24 hours of the donor's last message (Meta's
  customer-service window); otherwise Telegram says it could not be sent.
