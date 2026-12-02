# Google sign-in: Google Cloud setup

"Continue with Google" lets organisers sign in or sign up with a Google account. This page is the
setup you do **once, in Google Cloud Console, with your own Google login**. Time: about 15 minutes.
Cost: $0. Design: [AUTH_PLATFORM.md](../design/AUTH_PLATFORM.md). Rollout order:
[DEPLOY.md](./DEPLOY.md) steps R5 and R8.

You hand back exactly two values: the **Client ID** (`....apps.googleusercontent.com`) and the
**Client secret** (`GOCSPX-...`). Nothing else. The secret is shown in full only once.

> Console labels below come from Google's help pages. The console needs a login, so they were
> **not checked live**; small wording differences are possible.

**Before you start**, decide which Google account owns the project (use one you will keep). Google
deletes OAuth clients that are unused for 6 months (with an email warning first), and recovery goes
to this account.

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
  the account id (`sub`), name, email, email-verified flag and picture URL.

## Where the values go

| Value | Goes to | How | Never |
|---|---|---|---|
| Client ID | Worker secret `GOOGLE_CLIENT_ID` | Cloudflare API `PUT /accounts/{account_id}/workers/scripts/tourney/secrets` or dashboard → Workers & Pages → `tourney` → Settings → Variables and Secrets → Add → **Secret** | the repo, `wrangler.jsonc`, chat logs |
| Client secret | Worker secret `GOOGLE_CLIENT_SECRET` | same | same |
| Local dev (real Google) | `.dev.vars` (gitignored): `GOOGLE_CLIENT_ID=`, `GOOGLE_CLIENT_SECRET=` | copy `.dev.vars.example` | commit it |
| "Google sign-in" on/off | Platform console → `/platform/settings` | switch + Save | |

The Client ID is not secret, but the app treats both as secrets. The exact commands are in
[DEPLOY.md](./DEPLOY.md) step R5. Secrets survive later deploys. **Google sign-in is shown only
when both secrets exist and the console switch is on**; with either missing, the button is hidden
and `POST /api/auth/google/start` answers 404 `google_off`.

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
| How to get the name and logo | A custom domain you own (about $10 a year for a `.com`), then brand verification. Adding a domain later means: add the new origin and redirect URI in Google, change `BETTER_AUTH_URL`, add the hostname to the Turnstile widget. Accounts carry over; sessions do not. |

## Turning it on and checking it

1. Both secrets set, app deployed with Google off ([DEPLOY.md](./DEPLOY.md) R6).
2. Sign in as the platform admin → `/platform/settings` → **Google sign-in** panel → switch
   **Offer "Continue with Google"** on → Save. (The switch is disabled, with "Add Google keys first",
   while a secret is missing.) `GET /api/auth/me` now
   shows `config.google: true` and the login page shows the button.
3. `admin@tourney.app` is not a Google account, so connect yours: sign in with the password →
   `/account` → **Sign-in methods** → the Google row → **Connect**. (If you were signed in before the deploy,
   sign out and in once: connecting needs a current session, or the API answers 400
   `sign_in_again`.) Then sign out and use **Continue with Google**: you land in the same account.
4. In Testing mode, try the test user. Then **Publish app** and try a second Google account that
   is not on the list.

## When it goes wrong

| Symptom | Cause and fix |
|---|---|
| Google page "Error 400: redirect_uri_mismatch" | The registered redirect URI differs from `<origin>/api/auth/callback/google`. Check `BETTER_AUTH_URL`, scheme, port and that it was saved (allow up to a few hours). |
| Google page "Error 403: access_denied" | Testing mode and the address is not a test user. Add it, or publish. |
| Back on `/login?error=account_not_linked` | That email already has a Tourney account whose address was never verified (no email verification exists, so password accounts start unverified). Sign in with the password, then connect Google under Account. This is deliberate: it blocks pre-registration takeover. |
| `?error=signup_disabled` | No account uses that Google address and sign-up is closed (or invite-only without an invite). |
| `?error=banned` | The account is disabled in the console. |
| `?error=state_mismatch` | The sign-in was older than 10 minutes, opened in another browser, replayed, or cookies are blocked. Start again. |
| `?error=access_denied` | The person cancelled on Google's page. |
| `?error=google_failed` | Anything else (bad token, wrong client secret, Google error). Check Workers Logs; confirm both secrets. |
| No button | `config.google` is false: a secret is missing, or the console switch is off. |
| Google sign-in must stop now | Console switch off (seconds, no deploy), or delete the `GOOGLE_CLIENT_SECRET` secret. Linked users then need a password (the platform admin can reset it in the console). |

## Rotating the client secret

Google Cloud → the client → **Add secret** (a client can hold two) → set the new value as the
`GOOGLE_CLIENT_SECRET` Worker secret → check a sign-in → disable the old secret in Google.

## Unverified

Console labels and button names; whether Publish needs the privacy/terms links; the exact consent
wording without brand verification; Google's treatment of `workers.dev` for brand verification;
and everything about real Google until the first live sign-in has run (the code was tested against
a fake Google server only).
