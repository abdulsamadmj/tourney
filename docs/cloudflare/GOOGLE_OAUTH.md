# Google sign-in: Google Cloud setup

"Continue with Google" is **the only way organisers sign in or sign up** (captains use invite
links). Without a working Google client no organiser can sign in, so treat the client and its
secret as critical infrastructure. This page is the setup you do **once, in Google Cloud Console,
with your own Google login**. Time: about 15 minutes. Cost: $0. Design:
[AUTH_PLATFORM.md](../design/AUTH_PLATFORM.md). Rollout: [DEPLOY.md](./DEPLOY.md). If the client is
lost or suspended: "The OAuth app is suspended or deleted" below.

You hand back exactly two values: the **Client ID** (`....apps.googleusercontent.com`) and the
**Client secret** (`GOCSPX-...`). Nothing else. The secret is shown in full only once.

> Console labels below come from Google's help pages. The console needs a login, so they were
> **not checked live**; small wording differences are possible.

**Before you start**, decide which Google account owns the project (use one you will keep). Google
deletes OAuth clients that are unused for 6 months (with an email warning first), and recovery goes
to this account. Add a second owner to the project (IAM) so one lost Google account cannot lock you
out of the client.

## Console steps

| # | Where | Do |
|---|---|---|
| 1 | `https://console.cloud.google.com/projectcreate` | Project name `Tourney`. Leave Location as is. **Create**. Make sure the project picker (top bar) shows `Tourney` for every later step. |
| 2 | `https://console.cloud.google.com/auth/overview` → **Get started** | App name `Tourney`. User support email: your address. Audience: **External** (not Internal; not Personal, which can never be changed). Contact email: your address. Agree to the policy, **Create**. |
| 3 | **Branding** (`/auth/branding`) | App home page `https://tourney.samadmj4.workers.dev/`. Privacy policy `https://tourney.samadmj4.workers.dev/privacy`. Terms `https://tourney.samadmj4.workers.dev/terms`. Authorized domain `samadmj4.workers.dev`. Do **not** upload a logo (a logo forces brand verification). Save. If the console refuses the authorized domain, leave the three links empty for now and note it (see "workers.dev limits"). |
| 4 | **Data Access** (`/auth/scopes`) → **Add or remove scopes** | Tick only `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`. **Update**, **Save**. Nothing sensitive. |
| 5 | **Clients** (`/auth/clients`) → **Create client** | Application type **Web application**. Name `Tourney web`. Fill the two lists below. **Create**. |
| 6 | The dialog that appears | Copy the **Client ID** and the **Client secret**, or **Download JSON**. The full secret is shown only now. Lost it: open the client → **Add secret**. |
| 7 | **Audience** (`/auth/audience`) | Leave on **Testing** and add your own address under **Test users** for the first try. After the live check works (DEPLOY.md R8): **Publish app** → status "In production". |

Step 5 values: exact, no trailing slash on origins, no wildcards.

| Field | Values |
|---|---|
| Authorized JavaScript origins | `https://tourney.samadmj4.workers.dev` · `http://localhost:5173` · `http://localhost:8787` |
| Authorized redirect URIs | `https://tourney.samadmj4.workers.dev/api/auth/callback/google` · `http://localhost:5173/api/auth/callback/google` · `http://localhost:8787/api/auth/callback/google` |

- 5173 is `vite` (`npm run dev`), 8787 is `wrangler dev` (`npm run cf:dev`). A dev session on any
  other port cannot use real Google (the redirect must match exactly). Automated tests use a fake
  Google and need nothing registered.
- Changes can take from 5 minutes to a few hours to apply.
- On production the redirect URI is built from the Worker var **`BETTER_AUTH_URL`**
  (`<origin>/api/auth/callback/google`); on localhost it is the request origin. `BETTER_AUTH_URL`
  must therefore equal the origin you registered, exactly.
- The app asks for scopes `openid email profile` only, uses PKCE (S256), a one-time `state`
  and a nonce, and `prompt=select_account`. It stores no Google token. What it keeps from Google:
  the account id (`sub`), name, email (also on the linked account row, refreshed at each sign-in,
  shown on `/account`), email-verified flag and picture URL.

## Where the values go

| Value | Goes to | How | Never |
|---|---|---|---|
| Client ID | Worker secret `GOOGLE_CLIENT_ID` | Cloudflare API `PUT /accounts/{account_id}/workers/scripts/tourney/secrets` or dashboard → Workers & Pages → `tourney` → Settings → Variables and Secrets → Add → **Secret** | the repo, `wrangler.jsonc`, chat logs |
| Client secret | Worker secret `GOOGLE_CLIENT_SECRET` | same | same |
| Local dev (real Google) | `.dev.vars` (gitignored): `GOOGLE_CLIENT_ID=`, `GOOGLE_CLIENT_SECRET=` | copy `.dev.vars.example` | commit it |
| "Google sign-in" on/off | Platform console → `/platform/settings` | switch + Save | |

The Client ID is not secret, but the app treats both as secrets. The exact commands are in
[DEPLOY.md](./DEPLOY.md) step R5 (`put_secret`). Secrets survive later deploys. **Google sign-in
works only when both secrets exist and the console switch is on**; with either missing, the sign-in
page says "Sign-in is temporarily unavailable" (there is no password fallback) and
`POST /api/auth/google/start` answers 404 `google_off`. Signed-in sessions keep working; captains
are not affected.

## Testing mode or published

| | Testing | In production (published) |
|---|---|---|
| Who can sign in | Only addresses on the **Test users** list (up to 100 over the project's life). Others get Google's "Error 403: access_denied". | Anyone with a Google account. |
| Review by Google | None | None expected: only the three basic scopes, which are not sensitive. No user cap applies (the 100-user cap belongs to the "unverified app" screen for sensitive scopes). |
| Refresh-token expiry (7 days in Testing) | Irrelevant: the app stores no Google tokens. | Irrelevant. |
| Use for | The first live check with your own account (DEPLOY.md R8). | Real organisers. |

Whether **Publish** is blocked without the home page, privacy and terms links filled in, for an app
that only asks basic scopes, is **unconfirmed** (Google calls the links required "for all external
production apps"). The app ships `/privacy` and `/terms`; fill in the links. The privacy page
currently says "the admin's contact address will be published here": **put a real contact address
on it before publishing** (it is public and published under your name).

## `workers.dev` limits (branding)

| Question | Answer |
|---|---|
| Does `*.workers.dev` work as redirect URI and JavaScript origin? | **Yes.** `workers.dev` is on the Public Suffix List, so `samadmj4.workers.dev` counts as its own registrable domain. |
| Can the consent screen show the name "Tourney" and a logo? | **Very likely not.** That needs **brand verification**, which wants "a verified domain that you own". Every community report found for `pages.dev`, `vercel.app`, `web.app` and `github.io` was a rejection ("not registered to you"), even after Search Console verification. Not tested here. |
| What do users see without brand verification? | The consent screen shows the **domain** (`samadmj4.workers.dev`) instead of "Tourney", and no logo. A scary "unverified app" warning should not appear (that is tied to sensitive scopes: inferred from Google's wording, **confirm with a second Google account**). |
| How to get the name and logo | A custom domain you own (about $10 a year for a `.com`), then brand verification. Adding a domain later means: add the new origin and redirect URI in Google and change `BETTER_AUTH_URL`. Accounts carry over; sessions do not. |

## The switch and checking it

Production has Google on and the app published (done in the phase 2 rollout, DEPLOY.md R8).

1. `/platform/settings` → **Google sign-in** panel → **Offer "Continue with Google"**. The panel warns
   that turning it off blocks all organiser sign-in, yours included once your session ends; saving
   "off" asks again. (The switch is disabled, with "Add Google keys first", while a secret is missing.)
2. `GET /api/auth/me` shows `config.google: true` and `/login` shows the button (and nothing else).
3. `/account` shows the Google account you sign in with (address and picture; the address appears
   after the first Google sign-in following migration 0008). **Use a different Google account**
   replaces it; there is no "disconnect".
4. A new Google account: try a second Google account in a private window; with sign-up open it
   lands on `/new`.

## When it goes wrong

| Symptom | Cause and fix |
|---|---|
| Google page "Error 400: redirect_uri_mismatch" | The registered redirect URI differs from `<origin>/api/auth/callback/google`. Check `BETTER_AUTH_URL`, scheme, port and that it was saved (allow up to a few hours). |
| Google page "Error 403: access_denied" | Testing mode and the address is not a test user. Add it, or publish. |
| Back on `/login?error=account_not_linked` | That email already has a Tourney account whose address was never verified (it was a password account before 0008 and never connected Google). Deliberate: no implicit linking into an unverified address. Fix: the platform admin sends a recovery link ([PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md), "Lockout recovery"); the person opens it and connects Google on `/account`. |
| `/account?error=google_in_use` | "Use a different Google account" picked a Google account that already signs in to another Tourney account. Pick another one. |
| `?error=signup_disabled` | No account uses that Google address and sign-up is closed (or invite-only without an invite). |
| `?error=banned` | The account is disabled in the console. |
| `?error=state_mismatch` | The sign-in was older than 10 minutes, opened in another browser, replayed, or cookies are blocked. Start again. |
| `?error=access_denied` | The person cancelled on Google's page. |
| `?error=google_failed` | Anything else (bad token, wrong client secret, Google error). Check Workers Logs; confirm both secrets. |
| "Sign-in is temporarily unavailable", no button | `config.google` is false: a secret is missing, or the console switch is off. Nobody but captains can sign in until it is back. |
| Google sign-in must stop now | Console switch off (seconds, no deploy), or delete the `GOOGLE_CLIENT_SECRET` secret. **This stops every organiser sign-in** (there is no password fallback); open sessions keep working. |

## Rotating the client secret

Google Cloud → the client → **Add secret** (a client can hold two) → set the new value as the
`GOOGLE_CLIENT_SECRET` Worker secret → check a sign-in → disable the old secret in Google.

## The OAuth app is suspended or deleted

Google can suspend a project or client (a policy flag, a billing or abuse problem) and deletes
clients unused for 6 months. Every organiser sign-in then fails (`?error=google_failed`, or Google's
own error page); signed-in sessions and captain invite links keep working.

1. **Make a new client.** If the project is fine but the client is gone: Console steps 5 and 6 in
   the same project (same origins and redirect URIs). If the project itself is suspended: a new
   project, steps 1-7 (consent screen, scopes, client), then **Publish app**.
2. **Update the two Worker secrets** (DEPLOY.md, "API helpers"):
   ```sh
   export GOOGLE_CLIENT_ID='<new client id>' GOOGLE_CLIENT_SECRET='<new secret>'   # type them, do not save them
   put_secret GOOGLE_CLIENT_ID | jq .success
   put_secret GOOGLE_CLIENT_SECRET | jq .success
   unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET
   ```
   No deploy is needed; check with a sign-in in a private window.
3. **Accounts carry over.** Google's account id (`sub`) belongs to the Google account, not to the
   client, so every organiser lands in their own Tourney account with the new client (Google
   documents `sub` as unique and never reused for the account; a sign-in that lands in a new empty
   account instead means it differed: stop and check before going on).
4. Until the new client works, a platform admin who has no open session uses a recovery link
   ([PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md), "Lockout recovery") to reach the console.

## Unverified

Console labels and button names; whether Publish needs the privacy/terms links; the exact consent
wording without brand verification; Google's treatment of `workers.dev` for brand verification;
and everything about real Google until the first live sign-in has run (the code was tested against
a fake Google server only).
