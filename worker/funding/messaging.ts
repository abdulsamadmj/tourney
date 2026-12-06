/**
 * Outbound calls for funding (worker/routes/funding.ts): the WhatsApp Cloud API (download a
 * donor's screenshot, send the thank-you reply) and the Telegram Bot API (the organiser's claim
 * notifications). Secrets in worker/env.d.ts; setup in docs/cloudflare/FUNDING.md.
 */

export const GRAPH_BASE = 'https://graph.facebook.com/v23.0';

/** Screenshots larger than this are not kept (WhatsApp images are well under it). */
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;

const PROOF_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export interface Proof {
  bytes: ArrayBuffer;
  contentType: string;
  ext: string;
}

/** Hex HMAC-SHA256 check of Meta's X-Hub-Signature-256 header over the raw body (constant time). */
export async function validMetaSignature(raw: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const expected = [...mac].map(b => b.toString(16).padStart(2, '0')).join('');
  const given = header.slice('sha256='.length).toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/** A proof uploaded by the local bridge: only the screenshot types, at most PROOF_MAX_BYTES. */
export function proofFromBytes(bytes: ArrayBuffer, mime: string): Proof {
  const contentType = mime.split(';')[0].trim().toLowerCase();
  const ext = PROOF_TYPES[contentType];
  if (!ext) throw new Error(`unsupported proof type ${contentType}`);
  if (bytes.byteLength > PROOF_MAX_BYTES) throw new Error('proof too large');
  return { bytes, contentType, ext };
}

/** Download a WhatsApp media object (two steps: look up its URL, then fetch it with the token). */
export async function downloadWhatsAppMedia(env: Env, mediaId: string): Promise<Proof> {
  const auth = { authorization: `Bearer ${env.WA_ACCESS_TOKEN}` };
  const metaRes = await fetch(`${GRAPH_BASE}/${encodeURIComponent(mediaId)}`, { headers: auth });
  const meta = (await metaRes.json().catch(() => ({}))) as { url?: string; mime_type?: string; file_size?: number };
  if (!metaRes.ok || !meta.url) throw new Error(`whatsapp media lookup failed (${metaRes.status})`);
  const contentType = (meta.mime_type ?? '').split(';')[0].trim();
  const ext = PROOF_TYPES[contentType];
  if (!ext) throw new Error(`unsupported proof type ${contentType}`);
  if ((meta.file_size ?? 0) > PROOF_MAX_BYTES) throw new Error('proof too large');
  const res = await fetch(meta.url, { headers: auth });
  if (!res.ok) throw new Error(`whatsapp media download failed (${res.status})`);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > PROOF_MAX_BYTES) throw new Error('proof too large');
  return { bytes, contentType, ext };
}

/** Free-form text to a donor (only delivered inside WhatsApp's 24-hour customer service window). */
export async function sendWhatsAppText(env: Env, phoneNumberId: string, to: string, body: string): Promise<void> {
  const res = await fetch(`${GRAPH_BASE}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.WA_ACCESS_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { body } }),
  });
  if (!res.ok) throw new Error(`whatsapp send failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

// Telegram -------------------------------------------------------------------------------

export interface InlineButton {
  text: string;
  callback_data: string;
}

/** Escape for Telegram's HTML parse mode. */
export const tgEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function tg<T = unknown>(env: Env, method: string, body: Record<string, unknown> | FormData): Promise<T> {
  const init: RequestInit =
    body instanceof FormData
      ? { method: 'POST', body }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/${method}`, init);
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!data.ok) throw new Error(`telegram ${method} failed: ${data.description ?? res.status}`);
  return data.result as T;
}

/**
 * Send an HTML message, with the proof attached when there is one (photo, or document for a PDF).
 * Captions are capped at 1024 characters by Telegram, so long text goes in a message instead.
 * Answers the sent message id.
 */
export async function tgSend(env: Env, chatId: string, html: string, buttons: InlineButton[][], proof?: Proof | null): Promise<number> {
  const reply_markup = { inline_keyboard: buttons };
  if (proof && html.length <= 1024) {
    const form = new FormData();
    const field = proof.contentType === 'application/pdf' ? 'document' : 'photo';
    form.set('chat_id', chatId);
    form.set('caption', html);
    form.set('parse_mode', 'HTML');
    form.set('reply_markup', JSON.stringify(reply_markup));
    form.set(field, new Blob([proof.bytes], { type: proof.contentType }), `proof.${proof.ext}`);
    const sent = await tg<{ message_id: number }>(env, field === 'photo' ? 'sendPhoto' : 'sendDocument', form);
    return sent.message_id;
  }
  const sent = await tg<{ message_id: number }>(env, 'sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    reply_markup,
    link_preview_options: { is_disabled: true },
  });
  return sent.message_id;
}

export async function tgSetButtons(env: Env, chatId: string, messageId: number, buttons: InlineButton[][]): Promise<void> {
  await tg(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: buttons } });
}

export async function tgAnswer(env: Env, callbackId: string, text: string, alert = false): Promise<void> {
  await tg(env, 'answerCallbackQuery', { callback_query_id: callbackId, text, show_alert: alert });
}

export async function tgReply(env: Env, chatId: string, html: string, replyTo?: number): Promise<void> {
  await tg(env, 'sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
}
