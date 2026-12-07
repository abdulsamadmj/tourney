/**
 * Funding (migrations/0012_funding.sql, docs/cloudflare/FUNDING.md): a public fund page per
 * tournament fed by WhatsApp payment claims that an organiser confirms by hand.
 *
 *   POST /api/webhooks/whatsapp   Cloud API webhook (X-Hub-Signature-256 checked). A message with a
 *                                 12-digit UTR or an image/PDF, sent to a tournament's number, makes
 *                                 or extends a 'pending' donation and notifies its Telegram chat.
 *   POST /api/webhooks/telegram   Bot webhook (secret header checked): /start <code> links a chat,
 *                                 the Confirm / Reject / Reopen buttons decide a claim, a reply to a
 *                                 notification edits it ("500", "utr 1234...", "name Rahul").
 *   GET  /api/tournaments/:id/funding          public: goal, total, confirmed proofs (UTR masked)
 *   GET  /api/tournaments/:id/funding/admin    owner / co-admin: settings and every claim
 *   PUT  /api/tournaments/:id/funding          owner / co-admin: settings
 *   ...  donations/:donationId[/op|/screenshot], telegram-link   owner / co-admin
 *
 * Nothing is counted until a person confirms it: a UTR or screenshot proves nothing by itself. A
 * UTR is UNIQUE across the platform, so the same one is never counted twice. Screenshots live in
 * R2 under private/ (never served by /media) and phone numbers never leave the admin endpoints.
 * Webhooks answer 200 at once and do the work in waitUntil (Meta and Telegram retry slow answers).
 */
import {
  UTR_RE,
  cleanName,
  formatRupees,
  maskUtr,
  parseAmount,
  parseName,
  parseOrganiserEdit,
  parseUtr,
  publicName,
  type OrganiserEdit,
} from '../../src/lib/funding/parse';
import { breakdownGoal, breakdownOf, parseBreakdown, sponsoredRupees } from '../../src/lib/funding/breakdown';
import { requireTournamentRole, visibleTournament, type Ctx } from '../context';
import { ogRenderer } from '../og/stub';
import { purgeTournamentMeta } from '../pages';
import { badRequest, conflict, json, notFound, nowIso, readJson, str, int, HttpError } from '../http';
import {
  downloadWhatsAppMedia,
  proofFromBytes,
  sendWhatsAppText,
  tgAnswer,
  tgEscape,
  tgReply,
  tgSend,
  tgSetButtons,
  validMetaSignature,
  type InlineButton,
  type Proof,
} from '../funding/messaging';

/** A follow-up message from the same donor within this window adds to their open claim. */
const MERGE_MINUTES = 30;
const PUBLIC_PROOFS = 500;
const ADMIN_DONATIONS = 300;
const UPI_ID_RE = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;

type Status = 'pending' | 'confirmed' | 'rejected';
type Op = 'confirm' | 'reject' | 'reopen';

interface SettingsRow {
  tournament_id: string;
  enabled: number;
  goal_rupees: number;
  upi_id: string | null;
  payee_name: string | null;
  whatsapp_display: string | null;
  note: string | null;
  wa_phone_number_id: string | null;
  tg_chat_id: string | null;
  tg_link_code: string | null;
  /** JSON FundItem[] (src/lib/funding/breakdown.ts), 0013. */
  breakdown: string | null;
  updated_at: string;
}

interface DonationRow {
  id: number;
  tournament_id: string;
  utr: string | null;
  dup_utr: string | null;
  amount_paise: number | null;
  display_name: string;
  sender: string;
  phone_number_id: string | null;
  screenshot_key: string | null;
  message: string | null;
  status: Status;
  decided_by: string | null;
  created_at: string;
  updated_at: string;
  decided_at: string | null;
}

const settingsOf = (db: D1Database, tournamentId: string) =>
  db.prepare('SELECT * FROM funding_settings WHERE tournament_id = ?').bind(tournamentId).first<SettingsRow>();

const donationOf = (db: D1Database, tournamentId: string, id: number) =>
  db.prepare('SELECT * FROM donations WHERE id = ? AND tournament_id = ?').bind(id, tournamentId).first<DonationRow>();

const isUniqueError = (e: unknown) => /UNIQUE constraint failed/i.test(String(e));

const log = (event: string, data: Record<string, unknown>) => console.log(JSON.stringify({ event, ...data }));

/**
 * The fund page's link preview follows the total (worker/og: the `fund` card): drop the cached page
 * meta and queue the card for the renderer, which redraws it only when what it shows changed.
 */
async function refreshFundPreview(env: Env, tournamentId: string, origin = env.BETTER_AUTH_URL || 'https://tourney.samadmj4.workers.dev'): Promise<void> {
  try {
    const row = await env.DB.prepare('SELECT slug FROM tournaments WHERE id = ?').bind(tournamentId).first<{ slug: string }>();
    if (row) await purgeTournamentMeta(origin, row.slug);
    await ogRenderer(env).prewarm(tournamentId, origin, ['fund']);
  } catch (e) {
    log('funding_og_prewarm_failed', { tournament_id: tournamentId, message: String(e) });
  }
}

// Public page --------------------------------------------------------------------------

export async function publicFunding(c: Ctx, p: Record<string, string>): Promise<Response> {
  const t = await visibleTournament(c, p.id);
  const db = c.env.DB;
  const s = await settingsOf(db, t.id);
  if (!s?.enabled) return json({ enabled: false });
  const [totals, proofs] = await db.batch([
    db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN status = 'confirmed' THEN amount_paise END), 0) AS raised_paise,
                COUNT(CASE WHEN status = 'confirmed' THEN 1 END) AS donors,
                COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending
           FROM donations WHERE tournament_id = ?`,
      )
      .bind(t.id),
    db
      .prepare(
        `SELECT id, display_name, amount_paise, utr, decided_at FROM donations
          WHERE tournament_id = ? AND status = 'confirmed' ORDER BY decided_at DESC, id DESC LIMIT ?`,
      )
      .bind(t.id, PUBLIC_PROOFS),
  ]);
  const sum = (totals.results[0] ?? {}) as { raised_paise: number; donors: number; pending: number };
  const items = breakdownOf(s.breakdown);
  const response = json({
    enabled: true,
    goal_rupees: s.goal_rupees,
    // What the goal is made of; items a sponsor covers count as raised (sponsored_paise).
    breakdown: items,
    sponsored_paise: sponsoredRupees(items) * 100,
    upi_id: s.upi_id,
    payee_name: s.payee_name,
    whatsapp_display: s.whatsapp_display,
    note: s.note,
    raised_paise: sum.raised_paise,
    donors: sum.donors,
    pending: sum.pending,
    proofs: (proofs.results as unknown as DonationRow[]).map(d => ({
      id: d.id,
      name: d.display_name,
      amount_paise: d.amount_paise,
      utr: maskUtr(d.utr),
      verified_at: d.decided_at,
    })),
  });
  // Short browser cache only: a confirmation should show within seconds.
  if (t.is_public) response.headers.set('cache-control', 'public, max-age=10');
  return response;
}

// Organiser endpoints ------------------------------------------------------------------

function adminSettings(env: Env, s: SettingsRow | null) {
  return {
    enabled: !!s?.enabled,
    goal_rupees: s?.goal_rupees ?? 0,
    upi_id: s?.upi_id ?? null,
    payee_name: s?.payee_name ?? null,
    whatsapp_display: s?.whatsapp_display ?? null,
    note: s?.note ?? null,
    breakdown: breakdownOf(s?.breakdown),
    wa_phone_number_id: s?.wa_phone_number_id ?? null,
    telegram: {
      linked: !!s?.tg_chat_id,
      bot_username: env.TG_BOT_USERNAME || null,
      link_code: s?.tg_link_code ?? null,
    },
    // Which platform secrets are set (docs/cloudflare/FUNDING.md); values are never returned.
    platform: {
      whatsapp: !!(env.WA_ACCESS_TOKEN && env.WA_APP_SECRET && env.WA_VERIFY_TOKEN),
      telegram: !!(env.TG_BOT_TOKEN && env.TG_WEBHOOK_SECRET),
    },
  };
}

function adminDonation(d: DonationRow) {
  return {
    id: d.id,
    utr: d.utr,
    dup_utr: d.dup_utr,
    amount_paise: d.amount_paise,
    display_name: d.display_name,
    sender: d.sender,
    message: d.message,
    has_screenshot: !!d.screenshot_key,
    status: d.status,
    decided_by: d.decided_by,
    created_at: d.created_at,
    decided_at: d.decided_at,
  };
}

export async function adminFunding(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const db = c.env.DB;
  const [s, list] = await Promise.all([
    settingsOf(db, p.id),
    db.prepare('SELECT * FROM donations WHERE tournament_id = ? ORDER BY id DESC LIMIT ?').bind(p.id, ADMIN_DONATIONS).all<DonationRow>(),
  ]);
  return json({ settings: adminSettings(c.env, s), donations: list.results.map(adminDonation) });
}

export async function saveSettings(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const body = await readJson(c.request);
  if (typeof body.enabled !== 'boolean') throw badRequest('enabled must be true or false');
  const items = parseBreakdown(body.breakdown);
  if ('error' in items) throw badRequest(items.error);
  // With a breakdown the goal is its total; otherwise the organiser's own figure.
  const goal = items.length ? breakdownGoal(items) : int(body, 'goal_rupees', { required: true, min: 0, max: 100_000_000 })!;
  const upi = str(body, 'upi_id', { max: 256 })?.trim() || null;
  if (upi && !UPI_ID_RE.test(upi)) throw badRequest('upi_id is not a UPI ID (name@bank)');
  const payee = str(body, 'payee_name', { max: 100 })?.trim() || null;
  const wa = str(body, 'whatsapp_display', { max: 20 })?.replace(/[\s-]/g, '') || null;
  if (wa && !/^\+[1-9]\d{7,14}$/.test(wa)) throw badRequest('whatsapp_display must look like +919876543210');
  const note = str(body, 'note', { max: 1000 })?.trim() || null;
  const phoneId = str(body, 'wa_phone_number_id', { max: 30 })?.trim() || null;
  if (phoneId && !/^\d{5,30}$/.test(phoneId)) throw badRequest('wa_phone_number_id is the numeric Phone number ID from Meta');
  try {
    await c.env.DB.prepare(
      `INSERT INTO funding_settings (tournament_id, enabled, goal_rupees, upi_id, payee_name, whatsapp_display, note, wa_phone_number_id, breakdown, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT (tournament_id) DO UPDATE SET enabled = ?2, goal_rupees = ?3, upi_id = ?4, payee_name = ?5,
         whatsapp_display = ?6, note = ?7, wa_phone_number_id = ?8, breakdown = ?9, updated_at = ?10`,
    )
      .bind(p.id, body.enabled ? 1 : 0, goal, upi, payee, wa, note, phoneId, items.length ? JSON.stringify(items) : null, nowIso())
      .run();
  } catch (e) {
    if (isUniqueError(e)) throw conflict('That WhatsApp phone number ID is already used by another tournament.');
    throw e;
  }
  c.exec.waitUntil(refreshFundPreview(c.env, p.id, c.url.origin));
  return json(adminSettings(c.env, await settingsOf(c.env.DB, p.id)));
}

/** A fresh one-time code for `/start <code>` (the organiser opens t.me/<bot>?start=<code>). */
export async function telegramLink(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const code = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
  await c.env.DB.prepare(
    `INSERT INTO funding_settings (tournament_id, tg_link_code, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (tournament_id) DO UPDATE SET tg_link_code = ?2, updated_at = ?3`,
  )
    .bind(p.id, code, nowIso())
    .run();
  return json(adminSettings(c.env, await settingsOf(c.env.DB, p.id)));
}

export async function telegramUnlink(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  await c.env.DB.prepare('UPDATE funding_settings SET tg_chat_id = NULL, tg_link_code = NULL, updated_at = ? WHERE tournament_id = ?')
    .bind(nowIso(), p.id)
    .run();
  return json(adminSettings(c.env, await settingsOf(c.env.DB, p.id)));
}

function donationId(p: Record<string, string>): number {
  const n = Number(p.donationId);
  if (!Number.isSafeInteger(n) || n <= 0) throw notFound('Donation not found');
  return n;
}

export async function decideDonation(c: Ctx, p: Record<string, string>): Promise<Response> {
  const actor = requireTournamentRole(c, p.id, 'admin');
  const result = await decide(c.env, p.id, donationId(p), p.op as Op, actor.email);
  if ('error' in result) throw new HttpError(409, result.error, 'conflict');
  c.exec.waitUntil(afterDecision(c.env, result.donation, p.op as Op).catch(e => log('funding_after_decision_failed', { message: String(e) })));
  return json(adminDonation(result.donation));
}

export async function editDonation(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const body = await readJson(c.request);
  const edit: OrganiserEdit = {};
  const amount = int(body, 'amount_paise', { min: 1, max: 1_000_000_000 });
  if (amount !== undefined) edit.amountPaise = amount;
  const utr = str(body, 'utr', { max: 12 });
  if (utr !== undefined) {
    if (!UTR_RE.test(utr)) throw badRequest('utr must be 12 digits');
    edit.utr = utr;
  }
  const name = str(body, 'display_name', { max: 60 });
  if (name !== undefined) edit.name = cleanName(name);
  const result = await applyEdit(c.env.DB, p.id, donationId(p), edit);
  if ('error' in result) throw new HttpError(409, result.error, 'conflict');
  return json(adminDonation(result.donation));
}

export async function screenshot(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const d = await donationOf(c.env.DB, p.id, donationId(p));
  if (!d?.screenshot_key) throw notFound('No screenshot');
  const object = await c.env.MEDIA.get(d.screenshot_key);
  if (!object) throw notFound('No screenshot');
  const headers = new Headers({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
  object.writeHttpMetadata(headers);
  headers.set('content-security-policy', "default-src 'none'; img-src 'self' data:; sandbox");
  return new Response(object.body, { headers });
}

// Shared claim logic ---------------------------------------------------------------------

type Outcome = { donation: DonationRow } | { error: string };

/** Pending -> confirmed / rejected, or back to pending. Confirming needs an amount. */
async function decide(env: Env, tournamentId: string, id: number, op: Op, by: string): Promise<Outcome> {
  const db = env.DB;
  const d = await donationOf(db, tournamentId, id);
  if (!d) return { error: `Claim #${id} not found.` };
  if (op === 'reopen') {
    if (d.status === 'pending') return { error: `Claim #${id} is already pending.` };
  } else if (d.status !== 'pending') {
    return { error: `Claim #${id} is already ${d.status}. Reopen it first.` };
  }
  if (op === 'confirm' && !d.amount_paise) return { error: `Set the amount of claim #${id} first (reply to the message with e.g. 500).` };
  const next: Status = op === 'confirm' ? 'confirmed' : op === 'reject' ? 'rejected' : 'pending';
  const now = nowIso();
  const res = await db
    .prepare('UPDATE donations SET status = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND status = ?')
    .bind(next, next === 'pending' ? null : by, next === 'pending' ? null : now, now, id, d.status)
    .run();
  if (!res.meta.changes) return { error: `Claim #${id} changed meanwhile, try again.` };
  log('funding_decision', { tournament_id: tournamentId, donation: id, status: next, by });
  return { donation: { ...d, status: next, decided_by: next === 'pending' ? null : by, decided_at: next === 'pending' ? null : now, updated_at: now } };
}

/** Amount / UTR / public name changes. A UTR held by another claim is refused. */
async function applyEdit(db: D1Database, tournamentId: string, id: number, edit: OrganiserEdit): Promise<Outcome> {
  const d = await donationOf(db, tournamentId, id);
  if (!d) return { error: `Claim #${id} not found.` };
  if (d.status === 'confirmed' && (edit.amountPaise !== undefined || edit.utr !== undefined)) {
    return { error: `Claim #${id} is confirmed. Reopen it before changing the amount or UTR.` };
  }
  const next = {
    amount_paise: edit.amountPaise ?? d.amount_paise,
    utr: edit.utr ?? d.utr,
    dup_utr: edit.utr ? null : d.dup_utr,
    display_name: edit.name ?? d.display_name,
  };
  try {
    await db
      .prepare('UPDATE donations SET amount_paise = ?, utr = ?, dup_utr = ?, display_name = ?, updated_at = ? WHERE id = ?')
      .bind(next.amount_paise, next.utr, next.dup_utr, next.display_name, nowIso(), id)
      .run();
  } catch (e) {
    if (isUniqueError(e)) return { error: `UTR ${edit.utr} is already used by another claim.` };
    throw e;
  }
  return { donation: { ...d, ...next } };
}

const buttonsFor = (d: Pick<DonationRow, 'id' | 'status'>): InlineButton[][] =>
  d.status === 'pending'
    ? [[{ text: '✅ Confirm', callback_data: `f:confirm:${d.id}` }, { text: '❌ Reject', callback_data: `f:reject:${d.id}` }]]
    : [[{ text: `${d.status === 'confirmed' ? '✅ Confirmed' : '❌ Rejected'} · ↩️ Reopen`, callback_data: `f:reopen:${d.id}` }]];

/** The organiser's notification for a claim (Telegram HTML). */
async function claimCard(db: D1Database, d: DonationRow, tournamentName: string, heading: string): Promise<string> {
  let utrLine = d.utr ? `<code>${d.utr}</code>` : '❓ none sent';
  if (d.dup_utr) {
    const other = await db.prepare('SELECT id, status FROM donations WHERE utr = ?').bind(d.dup_utr).first<{ id: number; status: string }>();
    utrLine = `⚠️ <code>${d.dup_utr}</code> is already used by claim #${other?.id ?? '?'} (${other?.status ?? 'unknown'}). Likely a duplicate.`;
  }
  const lines = [
    `<b>${tgEscape(heading)} #${d.id}</b> · ${tgEscape(tournamentName)}`,
    `<b>Amount:</b> ${d.amount_paise ? formatRupees(d.amount_paise) : '❓ not stated'}`,
    `<b>UTR:</b> ${utrLine}`,
    `<b>From:</b> ${tgEscape(d.display_name)} (+${tgEscape(d.sender)})`,
  ];
  if (d.message) lines.push(`<i>“${tgEscape(d.message.slice(0, 200))}”</i>`);
  lines.push(
    '',
    'Check this credit in your bank or UPI app, then tap a button. Reply to this message to fix it: <code>500</code>, <code>utr 123456789012</code> or <code>name Rahul K</code>.',
  );
  return lines.join('\n');
}

async function notifyOrganiser(env: Env, s: SettingsRow, d: DonationRow, heading: string, proof?: Proof | null): Promise<void> {
  if (!s.tg_chat_id || !env.TG_BOT_TOKEN) {
    log('funding_no_telegram', { tournament_id: s.tournament_id, donation: d.id });
    return;
  }
  const t = await env.DB.prepare('SELECT name FROM tournaments WHERE id = ?').bind(s.tournament_id).first<{ name: string }>();
  const html = await claimCard(env.DB, d, t?.name ?? 'Tournament', heading);
  const messageId = await tgSend(env, s.tg_chat_id, html, buttonsFor(d), proof);
  await env.DB.prepare('INSERT OR IGNORE INTO donation_tg_messages (chat_id, message_id, donation_id) VALUES (?, ?, ?)')
    .bind(s.tg_chat_id, messageId, d.id)
    .run();
}

/** After a decision from either side: refresh every notification's buttons and the fund preview, thank the donor on confirm. */
async function afterDecision(env: Env, d: DonationRow, op: Op): Promise<void> {
  await refreshFundPreview(env, d.tournament_id);
  const { results } = await env.DB.prepare('SELECT chat_id, message_id FROM donation_tg_messages WHERE donation_id = ?')
    .bind(d.id)
    .all<{ chat_id: string; message_id: number }>();
  if (env.TG_BOT_TOKEN) {
    await Promise.all(
      results.map(m => tgSetButtons(env, m.chat_id, m.message_id, buttonsFor(d)).catch(e => log('funding_tg_edit_failed', { message: String(e) }))),
    );
  }
  if (op === 'confirm' && d.phone_number_id && d.amount_paise && env.WA_ACCESS_TOKEN) {
    const t = await env.DB.prepare('SELECT name FROM tournaments WHERE id = ?').bind(d.tournament_id).first<{ name: string }>();
    const body = `✅ Received ${formatRupees(d.amount_paise)} for ${t?.name ?? 'the tournament'}. Thank you for your support!`;
    try {
      await sendWhatsAppText(env, d.phone_number_id, d.sender, body);
    } catch (e) {
      // Outside the 24-hour window WhatsApp needs a template; the organiser is told, nothing else breaks.
      log('funding_thanks_failed', { donation: d.id, message: String(e) });
      const s = await settingsOf(env.DB, d.tournament_id);
      if (s?.tg_chat_id && env.TG_BOT_TOKEN) {
        await tgReply(env, s.tg_chat_id, `Claim #${d.id} is confirmed, but the WhatsApp thank-you could not be sent (more than 24 h since their last message?).`);
      }
    }
  }
}

// WhatsApp webhook -----------------------------------------------------------------------

/** Meta's subscription check: echo hub.challenge when the verify token matches. */
export async function whatsappVerify(c: Ctx): Promise<Response> {
  const q = c.url.searchParams;
  const token = c.env.WA_VERIFY_TOKEN;
  if (q.get('hub.mode') === 'subscribe' && token && q.get('hub.verify_token') === token) {
    return new Response(q.get('hub.challenge') ?? '', { headers: { 'content-type': 'text/plain' } });
  }
  return new Response('Forbidden', { status: 403 });
}

export async function whatsappWebhook(c: Ctx): Promise<Response> {
  if (!c.env.WA_APP_SECRET) return new Response('Not configured', { status: 503 });
  const raw = await c.request.text();
  if (raw.length > 1_000_000) return new Response('Too large', { status: 413 });
  if (!(await validMetaSignature(raw, c.request.headers.get('x-hub-signature-256'), c.env.WA_APP_SECRET))) {
    return new Response('Bad signature', { status: 401 });
  }
  let body: WaPayload;
  try {
    body = JSON.parse(raw) as WaPayload;
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }
  c.exec.waitUntil(processWhatsApp(c.env, body).catch(e => log('funding_whatsapp_failed', { message: String(e), stack: e instanceof Error ? e.stack : undefined })));
  return new Response('OK');
}

interface WaMedia {
  id: string;
  mime_type?: string;
  caption?: string;
}
interface WaMessage {
  id: string;
  from: string;
  type: string;
  text?: { body?: string };
  image?: WaMedia;
  document?: WaMedia;
}
interface WaPayload {
  entry?: {
    changes?: {
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: { wa_id?: string; profile?: { name?: string } }[];
        messages?: WaMessage[];
      };
    }[];
  }[];
}

async function processWhatsApp(env: Env, body: WaPayload): Promise<void> {
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      // Only inbound customer messages; status updates and the app's own echoes are ignored.
      if (change.field !== 'messages' || !v?.messages?.length) continue;
      const phoneNumberId = v.metadata?.phone_number_id;
      if (!phoneNumberId) continue;
      const s = await env.DB.prepare('SELECT * FROM funding_settings WHERE wa_phone_number_id = ? AND enabled = 1')
        .bind(phoneNumberId)
        .first<SettingsRow>();
      if (!s) {
        log('funding_unknown_number', { phone_number_id: phoneNumberId });
        continue;
      }
      for (const m of v.messages) {
        const fresh = await env.DB.prepare('INSERT OR IGNORE INTO funding_events (id) VALUES (?)').bind(`wa:${m.id}`).run();
        if (!fresh.meta.changes) continue;
        const profile = v.contacts?.find(ct => ct.wa_id === m.from)?.profile?.name ?? v.contacts?.[0]?.profile?.name;
        await handleClaimMessage(env, s, m, profile ?? null, phoneNumberId);
      }
    }
  }
}

async function handleClaimMessage(env: Env, s: SettingsRow, m: WaMessage, profileName: string | null, phoneNumberId: string): Promise<void> {
  let text = '';
  let media: WaMedia | undefined;
  if (m.type === 'text') text = m.text?.body ?? '';
  else if (m.type === 'image' && m.image) [media, text] = [m.image, m.image.caption ?? ''];
  else if (m.type === 'document' && m.document && /^(image\/|application\/pdf)/.test(m.document.mime_type ?? '')) [media, text] = [m.document, m.document.caption ?? ''];
  else return;
  await ingestClaim(env, s, {
    from: m.from,
    text,
    profileName,
    phoneNumberId,
    loadProof: media ? () => downloadWhatsAppMedia(env, media.id) : null,
  });
}

/** One incoming WhatsApp message, from the Cloud API webhook or the local bridge. */
interface ClaimInput {
  /** Donor's WhatsApp number, digits only. */
  from: string;
  text: string;
  profileName: string | null;
  /** Cloud API number it reached (enables the thank-you reply); null for the read-only bridge. */
  phoneNumberId: string | null;
  /** Bridge only: the chat to send the thank-you to (WhatsApp JID). */
  replyTo?: string | null;
  loadProof: (() => Promise<Proof>) | null;
  /** What was read off the screenshot (local bridge: Claude on the organiser's machine). */
  read?: ScreenshotRead | null;
}

/** A screenshot as read by the bridge; only fills what the message text lacks. */
interface ScreenshotRead {
  is_payment: boolean;
  status?: 'success' | 'failed' | 'pending' | 'unknown';
  amount_paise?: number | null;
  utr?: string | null;
  payee?: string | null;
}

/** Validated `read` from a bridge body (anything malformed: null). */
function screenshotReadOf(raw: unknown): ScreenshotRead | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.is_payment !== true) return r.is_payment === false ? { is_payment: false } : null;
  const amount = typeof r.amount_paise === 'number' && Number.isInteger(r.amount_paise) && r.amount_paise > 0 && r.amount_paise <= 1_000_000_000 ? r.amount_paise : null;
  return {
    is_payment: true,
    status: r.status === 'success' || r.status === 'failed' || r.status === 'pending' ? r.status : 'unknown',
    amount_paise: amount,
    utr: typeof r.utr === 'string' && UTR_RE.test(r.utr) ? r.utr : null,
    payee: typeof r.payee === 'string' ? cleanName(r.payee).slice(0, 80) : null,
  };
}

/** One line for the organiser: what the screenshot shows. */
function readNote(r: ScreenshotRead): string {
  if (!r.is_payment) return '🔎 Screenshot: does not look like a payment';
  const parts = [
    r.amount_paise ? formatRupees(r.amount_paise) : 'amount not visible',
    r.status === 'success' ? 'success' : r.status === 'failed' ? '⚠️ FAILED' : r.status === 'pending' ? '⚠️ pending' : 'status unclear',
    r.payee ? `paid to ${r.payee}` : null,
    r.utr ? `UTR ${r.utr}` : 'no UTR on screen',
  ].filter(Boolean);
  return `🔎 Screenshot: ${parts.join(' · ')}`;
}

async function ingestClaim(env: Env, s: SettingsRow, input: ClaimInput): Promise<void> {
  const { from, text, profileName, phoneNumberId } = input;
  const read = input.read ?? null;
  // The donor's own words win; the screenshot fills the gaps (a person still confirms).
  const utr = parseUtr(text) ?? (read?.is_payment && read.status !== 'failed' ? (read.utr ?? null) : null);
  // Ordinary chat on the business number: not a payment claim.
  if (!utr && !input.loadProof) return;
  const amount = parseAmount(text) ?? (read?.is_payment && read.status !== 'failed' ? (read.amount_paise ?? null) : null);
  const askedName = parseName(text);
  const db = env.DB;

  let proof: Proof | null = null;
  let screenshotKey: string | null = null;
  if (input.loadProof) {
    try {
      proof = await input.loadProof();
      screenshotKey = `private/funding/${s.tournament_id}/${crypto.randomUUID()}.${proof.ext}`;
      await env.MEDIA.put(screenshotKey, proof.bytes, { httpMetadata: { contentType: proof.contentType } });
    } catch (e) {
      log('funding_proof_failed', { tournament_id: s.tournament_id, message: String(e) });
      proof = null;
      screenshotKey = null;
    }
  }

  // The same donor often sends the screenshot and the UTR as two messages: fold them into one claim.
  const since = new Date(Date.now() - MERGE_MINUTES * 60_000).toISOString();
  const open = await db
    .prepare(
      `SELECT * FROM donations WHERE tournament_id = ? AND sender = ? AND status = 'pending' AND created_at > ?
        ORDER BY id DESC LIMIT 1`,
    )
    .bind(s.tournament_id, from, since)
    .first<DonationRow>();
  const mergeable = open && !(utr && open.utr && open.utr !== utr) && !(screenshotKey && open.screenshot_key);

  // A UTR another claim holds is kept aside as dup_utr, never stored in utr.
  let ownUtr = utr;
  let dupUtr: string | null = null;
  if (utr && !(mergeable && open!.utr === utr)) {
    const holder = await db.prepare('SELECT id FROM donations WHERE utr = ?').bind(utr).first<{ id: number }>();
    if (holder) [ownUtr, dupUtr] = [null, utr];
  }
  const message = [text.trim(), read ? readNote(read) : ''].filter(Boolean).join('\n').slice(0, 1000) || null;

  const write = async (u: string | null, dup: string | null): Promise<DonationRow> => {
    if (mergeable) {
      const merged: DonationRow = {
        ...open!,
        utr: open!.utr ?? u,
        dup_utr: dup ?? open!.dup_utr,
        amount_paise: amount ?? open!.amount_paise,
        display_name: askedName ?? open!.display_name,
        screenshot_key: open!.screenshot_key ?? screenshotKey,
        message: [open!.message, message].filter(Boolean).join('\n').slice(0, 1000) || null,
        updated_at: nowIso(),
      };
      await db
        .prepare('UPDATE donations SET utr = ?, dup_utr = ?, amount_paise = ?, display_name = ?, screenshot_key = ?, message = ?, updated_at = ? WHERE id = ?')
        .bind(merged.utr, merged.dup_utr, merged.amount_paise, merged.display_name, merged.screenshot_key, merged.message, merged.updated_at, merged.id)
        .run();
      return merged;
    }
    const row = await db
      .prepare(
        `INSERT INTO donations (tournament_id, utr, dup_utr, amount_paise, display_name, sender, phone_number_id, screenshot_key, message, reply_to)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .bind(s.tournament_id, u, dup, amount, askedName ?? publicName(profileName), from, phoneNumberId, screenshotKey, message, input.replyTo ?? null)
      .first<DonationRow>();
    return row!;
  };

  let d: DonationRow;
  try {
    d = await write(ownUtr, dupUtr);
  } catch (e) {
    // Lost a race for the same UTR with another message: store it as a duplicate instead.
    if (!isUniqueError(e) || !ownUtr) throw e;
    d = await write(null, ownUtr);
  }
  log('funding_claim', { tournament_id: s.tournament_id, donation: d.id, merged: !!mergeable, utr: !!d.utr, dup: !!d.dup_utr, proof: !!screenshotKey });
  await notifyOrganiser(env, s, d, mergeable ? 'Claim updated' : 'New payment claim', proof);
}

// Local WhatsApp bridge -------------------------------------------------------------------

/** Base64 screenshots up to PROOF_MAX_BYTES plus JSON overhead. */
const BRIDGE_MAX_BODY = 8 * 1024 * 1024;

interface BridgeMessage {
  /** The linked WhatsApp account's own number, digits only: matched against funding_settings.whatsapp_display. */
  account?: string;
  id?: string;
  from?: string;
  text?: string;
  profile_name?: string | null;
  media?: { mime?: string; data?: string } | null;
  /** What Claude read off the screenshot on the organiser's machine (tools/wa-listener). */
  read?: unknown;
  /** The chat's JID ('<number>@s.whatsapp.net' or '<id>@lid'), for the thank-you reply. */
  jid?: string | null;
}

/**
 * POST /api/webhooks/bridge: one message from the read-only linked-device listener on the
 * organiser's machine (tools/wa-listener). It already dropped everything that is not a direct
 * message with a UTR or an image / PDF. Authenticated with WA_BRIDGE_TOKEN (X-Bridge-Token).
 * Answers after the claim is stored, so the listener can retry a failure.
 */
export async function bridgeWebhook(c: Ctx): Promise<Response> {
  const token = c.env.WA_BRIDGE_TOKEN;
  if (!token) return new Response('Not configured', { status: 503 });
  const given = c.request.headers.get('x-bridge-token') ?? '';
  if (!(await sameSecret(given, token))) return new Response('Forbidden', { status: 403 });
  if (Number(c.request.headers.get('content-length') ?? '0') > BRIDGE_MAX_BODY) return new Response('Too large', { status: 413 });
  const raw = await c.request.text();
  if (raw.length > BRIDGE_MAX_BODY) return new Response('Too large', { status: 413 });
  let m: BridgeMessage;
  try {
    m = JSON.parse(raw) as BridgeMessage;
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }
  const account = (m.account ?? '').replace(/\D/g, '');
  const from = (m.from ?? '').replace(/\D/g, '');
  if (!account || !from || !m.id || m.id.length > 200) return json({ error: 'account, from and id are required', code: 'bad_request' }, 400);

  const s = await c.env.DB.prepare("SELECT * FROM funding_settings WHERE enabled = 1 AND replace(whatsapp_display, '+', '') = ?")
    .bind(account)
    .first<SettingsRow>();
  if (!s) return json({ error: 'No tournament collects on this WhatsApp number (Admin → Funding: WhatsApp number).', code: 'unknown_account' }, 404);

  const fresh = await c.env.DB.prepare('INSERT OR IGNORE INTO funding_events (id) VALUES (?)').bind(`bridge:${m.id}`).run();
  if (!fresh.meta.changes) return json({ ok: true, duplicate: true });

  const read = screenshotReadOf(m.read);
  // A screenshot that is not a payment and no UTR typed with it: nothing for the organiser to check
  // (the listener filters these already; this covers an older one).
  if (read && !read.is_payment && !parseUtr(m.text ?? '')) return json({ ok: true, ignored: 'not_a_payment' });
  const media = m.media?.data ? m.media : null;
  try {
    await ingestClaim(c.env, s, {
      from,
      text: (m.text ?? '').slice(0, 4000),
      profileName: m.profile_name ?? null,
      phoneNumberId: null,
      loadProof: media ? async () => proofFromBytes(base64Bytes(media.data!), media.mime ?? '') : null,
      read,
      replyTo: typeof m.jid === 'string' && /^[0-9]{5,30}@(s\.whatsapp\.net|lid)$/.test(m.jid) ? m.jid : null,
    });
  } catch (e) {
    // Let the listener retry: forget the event id.
    await c.env.DB.prepare('DELETE FROM funding_events WHERE id = ?').bind(`bridge:${m.id}`).run();
    throw e;
  }
  return json({ ok: true });
}

/** Thank-yous older than this are not sent any more (a listener that was off for days stays quiet). */
const THANKS_MAX_AGE_HOURS = 72;

/** The bridge's shared secret check, for the outbox routes. */
async function bridgeAuthorised(c: Ctx): Promise<boolean> {
  const token = c.env.WA_BRIDGE_TOKEN;
  return !!token && (await sameSecret(c.request.headers.get('x-bridge-token') ?? '', token));
}

/**
 * GET /api/webhooks/bridge/outbox?account=<digits>: thank-you messages for the listener to send.
 * Confirmed bridge claims (no Cloud API number) of the tournament collecting on that WhatsApp
 * account that were never thanked, decided in the last 72 h. The listener sends each one and
 * reports it with POST .../outbox/:donationId, so a reply goes out at most once.
 */
export async function bridgeOutbox(c: Ctx): Promise<Response> {
  if (!(await bridgeAuthorised(c))) return new Response('Forbidden', { status: 403 });
  const account = (c.url.searchParams.get('account') ?? '').replace(/\D/g, '');
  if (!account) return json({ error: 'account is required', code: 'bad_request' }, 400);
  const since = new Date(Date.now() - THANKS_MAX_AGE_HOURS * 3_600_000).toISOString();
  const { results } = await c.env.DB.prepare(
    `SELECT d.id, d.sender, d.reply_to, d.amount_paise, d.display_name, d.thanks_note, t.name AS tournament, t.slug
       FROM donations d
       JOIN funding_settings s ON s.tournament_id = d.tournament_id
       JOIN tournaments t ON t.id = d.tournament_id
      WHERE s.enabled = 1 AND replace(s.whatsapp_display, '+', '') = ?
        AND d.status = 'confirmed' AND d.thanked_at IS NULL AND d.phone_number_id IS NULL
        AND d.amount_paise IS NOT NULL AND d.decided_at > ?
      ORDER BY d.decided_at LIMIT 20`,
  )
    .bind(account, since)
    .all<{ id: number; sender: string; reply_to: string | null; amount_paise: number; display_name: string; thanks_note: string | null; tournament: string; slug: string }>();
  const origin = c.env.BETTER_AUTH_URL || c.url.origin;
  return json({
    messages: results.map(r => ({
      id: r.id,
      to: r.reply_to ?? `${r.sender}@s.whatsapp.net`,
      // A custom message (0015, e.g. a correction) replaces the standard thank-you.
      text: r.thanks_note ?? thanksText(r.amount_paise, r.tournament, r.display_name, `${origin}/t/${r.slug}/fund`),
    })),
  });
}

/** POST /api/webhooks/bridge/outbox/:donationId: the listener sent the thank-you. */
export async function bridgeOutboxSent(c: Ctx, p: Record<string, string>): Promise<Response> {
  if (!(await bridgeAuthorised(c))) return new Response('Forbidden', { status: 403 });
  await c.env.DB.prepare('UPDATE donations SET thanked_at = ? WHERE id = ? AND thanked_at IS NULL').bind(nowIso(), Number(p.donationId)).run();
  return json({ ok: true });
}

/** "✅ Received ₹500 for SpaceBar Cup. Thank you, Rahul! It's on the fund page now: <url>" */
export function thanksText(amountPaise: number, tournament: string, name: string, url: string): string {
  const who = name && name !== 'Anonymous' ? `, ${name.split(' ')[0]}` : '';
  return `✅ Received ${formatRupees(amountPaise)} for ${tournament}. Thank you${who}! It's on the fund page now: ${url}`;
}

function base64Bytes(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** Constant-time comparison via HMAC digests (equal length whatever the input). */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', crypto.getRandomValues(new Uint8Array(32)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const [x, y] = await Promise.all([a, b].map(v => crypto.subtle.sign('HMAC', key, new TextEncoder().encode(v))));
  const ua = new Uint8Array(x);
  const ub = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

// Telegram webhook -----------------------------------------------------------------------

interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: { id: number };
  text?: string;
  reply_to_message?: { message_id: number };
}
interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; data?: string; message?: TgMessage };
}

export async function telegramWebhook(c: Ctx): Promise<Response> {
  const secret = c.env.TG_WEBHOOK_SECRET;
  if (!secret || !c.env.TG_BOT_TOKEN) return new Response('Not configured', { status: 503 });
  if (c.request.headers.get('x-telegram-bot-api-secret-token') !== secret) return new Response('Forbidden', { status: 403 });
  let update: TgUpdate;
  try {
    update = (await c.request.json()) as TgUpdate;
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }
  c.exec.waitUntil(processTelegram(c.env, update).catch(e => log('funding_telegram_failed', { message: String(e), stack: e instanceof Error ? e.stack : undefined })));
  return new Response('OK');
}

async function processTelegram(env: Env, u: TgUpdate): Promise<void> {
  const fresh = await env.DB.prepare('INSERT OR IGNORE INTO funding_events (id) VALUES (?)').bind(`tg:${u.update_id}`).run();
  if (!fresh.meta.changes) return;
  if (u.callback_query) return onButton(env, u.callback_query);
  const msg = u.message;
  if (!msg?.text) return;
  const chatId = String(msg.chat.id);
  const db = env.DB;

  const start = /^\/start(?:@\w+)?(?:\s+([0-9a-f]{24}))?\s*$/.exec(msg.text.trim());
  if (start) {
    if (!start[1]) {
      await tgReply(env, chatId, 'Open the Telegram link from your tournament\'s <b>Admin → Funding</b> page to get payment claims here.');
      return;
    }
    const s = await db.prepare('SELECT tournament_id FROM funding_settings WHERE tg_link_code = ?').bind(start[1]).first<{ tournament_id: string }>();
    if (!s) {
      await tgReply(env, chatId, 'That link has expired. Make a new one on the Funding page.');
      return;
    }
    await db.prepare('UPDATE funding_settings SET tg_chat_id = ?, tg_link_code = NULL, updated_at = ? WHERE tournament_id = ?')
      .bind(chatId, nowIso(), s.tournament_id)
      .run();
    const t = await db.prepare('SELECT name FROM tournaments WHERE id = ?').bind(s.tournament_id).first<{ name: string }>();
    await tgReply(env, chatId, `✅ Linked. Payment claims for <b>${tgEscape(t?.name ?? 'your tournament')}</b> will arrive here.`);
    return;
  }

  // A reply to a claim notification edits that claim.
  const ref = msg.reply_to_message?.message_id;
  if (!ref) return;
  const link = await db
    .prepare(
      `SELECT d.tournament_id, d.id FROM donation_tg_messages m JOIN donations d ON d.id = m.donation_id
        JOIN funding_settings s ON s.tournament_id = d.tournament_id AND s.tg_chat_id = m.chat_id
       WHERE m.chat_id = ? AND m.message_id = ?`,
    )
    .bind(chatId, ref)
    .first<{ tournament_id: string; id: number }>();
  if (!link) return;
  const edit = parseOrganiserEdit(msg.text);
  if (!edit) {
    await tgReply(env, chatId, 'Send <code>500</code> for the amount, <code>utr 123456789012</code> or <code>name Rahul K</code>.', msg.message_id);
    return;
  }
  const result = await applyEdit(db, link.tournament_id, link.id, edit);
  if ('error' in result) {
    await tgReply(env, chatId, `⚠️ ${tgEscape(result.error)}`, msg.message_id);
    return;
  }
  const s = await settingsOf(db, link.tournament_id);
  if (s) await notifyOrganiser(env, s, result.donation, 'Claim edited');
}

async function onButton(env: Env, q: NonNullable<TgUpdate['callback_query']>): Promise<void> {
  const m = /^f:(confirm|reject|reopen):(\d+)$/.exec(q.data ?? '');
  const chatId = q.message ? String(q.message.chat.id) : null;
  if (!m || !chatId) return tgAnswer(env, q.id, 'Unknown button');
  const id = Number(m[2]);
  // Only the chat linked to the claim's tournament may decide it.
  const row = await env.DB.prepare(
    `SELECT d.tournament_id FROM donations d JOIN funding_settings s ON s.tournament_id = d.tournament_id
      WHERE d.id = ? AND s.tg_chat_id = ?`,
  )
    .bind(id, chatId)
    .first<{ tournament_id: string }>();
  if (!row) return tgAnswer(env, q.id, 'This chat is not linked to that tournament any more.', true);
  const op = m[1] as Op;
  const result = await decide(env, row.tournament_id, id, op, `telegram:${chatId}`);
  if ('error' in result) return tgAnswer(env, q.id, result.error, true);
  const d = result.donation;
  await tgAnswer(env, q.id, op === 'confirm' ? `✅ ${d.amount_paise ? formatRupees(d.amount_paise) : ''} confirmed` : op === 'reject' ? '❌ Rejected' : '↩️ Back to pending');
  await afterDecision(env, d, op);
}

