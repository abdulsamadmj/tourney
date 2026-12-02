/**
 * Realtime for the Cloudflare backend: one WebSocket per tournament to its AuctionRoom
 * Durable Object, shared by every subscriber in the tab. The server says "topic X
 * changed" and subscribers reload (same contract as the Supabase postgres_changes
 * callbacks). For the auction topic the message also carries the new live snapshot,
 * stored in liveCache, so that reload is answered locally without any request.
 *
 * Reconnects with exponential backoff (1s -> 30s, jittered), sends a heartbeat every
 * 25s, and after a reconnect notifies every subscriber once so missed updates resync.
 */
import { wsUrl } from './api';
import { dropLiveSnapshot, putLiveSnapshot, type LiveSnapshot } from './liveCache';

export type Topic = 'auction' | 'matches';

const HEARTBEAT_MS = 25_000;
const MAX_BACKOFF_MS = 30_000;
const IDLE_CLOSE_MS = 3_000;
const COALESCE_MS = 40;

class TournamentChannel {
  private ws: WebSocket | null = null;
  private listeners = new Map<Topic, Set<() => void>>();
  private attempt = 0;
  private everOpened = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Set<Topic>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly tournamentId: string) {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.wake);
      document.addEventListener('visibilitychange', this.wake);
    }
  }

  subscribe(topic: Topic, fn: () => void): () => void {
    if (!this.listeners.has(topic)) this.listeners.set(topic, new Set());
    this.listeners.get(topic)!.add(fn);
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (!this.ws) this.connect();
    return () => {
      this.listeners.get(topic)?.delete(fn);
      if (this.listenerCount() === 0 && !this.idleTimer) {
        // Grace period so route changes don't drop and re-open the socket.
        this.idleTimer = setTimeout(() => {
          this.idleTimer = null;
          if (this.listenerCount() === 0) this.close();
        }, IDLE_CLOSE_MS);
      }
    };
  }

  private listenerCount(): number {
    let n = 0;
    this.listeners.forEach(set => (n += set.size));
    return n;
  }

  private readonly wake = () => {
    if (document.visibilityState === 'hidden' || this.listenerCount() === 0) return;
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.attempt = 0;
      this.connect();
    }
  };

  private connect(): void {
    const ws = new WebSocket(wsUrl(`/api/realtime/${encodeURIComponent(this.tournamentId)}?topics=auction,matches`));
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('ping');
      }, HEARTBEAT_MS);
      if (this.everOpened) this.listeners.forEach((_, topic) => this.queue(topic)); // resync after a gap
      this.everOpened = true;
    };
    ws.onmessage = ev => {
      if (typeof ev.data !== 'string' || ev.data === 'pong') return;
      try {
        const msg = JSON.parse(ev.data) as { type?: string; topic?: Topic; epoch?: string; seq?: number; snapshot?: LiveSnapshot };
        if (msg.type !== 'update' || !msg.topic) return;
        if (msg.topic === 'auction' && msg.snapshot && msg.epoch && typeof msg.seq === 'number') {
          putLiveSnapshot(this.tournamentId, msg.epoch, msg.seq, msg.snapshot);
        }
        this.queue(msg.topic);
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      dropLiveSnapshot(this.tournamentId); // updates may be missed until we reconnect
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = null;
      if (this.ws !== ws) return; // replaced or closed on purpose
      this.ws = null;
      if (this.listenerCount() > 0) this.scheduleReconnect();
    };
    ws.onerror = () => {
      // onclose follows and handles the retry
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.attempt);
    const delay = Math.round(base * (0.75 + Math.random() * 0.5));
    this.attempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.listenerCount() > 0) this.connect();
    }, delay);
  }

  /** Coalesce bursts (a sale touches several tables) into one callback per topic. */
  private queue(topic: Topic): void {
    this.pending.add(topic);
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const topics = [...this.pending];
      this.pending.clear();
      for (const t of topics) this.listeners.get(t)?.forEach(fn => fn());
    }, COALESCE_MS);
  }

  private close(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    const ws = this.ws;
    this.ws = null;
    this.everOpened = false;
    dropLiveSnapshot(this.tournamentId);
    ws?.close(1000, 'idle');
  }
}

const channels = new Map<string, TournamentChannel>();

/** Subscribe to `topic` updates of a tournament. Returns the unsubscribe function. */
export function subscribeTopic(tournamentId: string, topic: Topic, onUpdate: () => void): () => void {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return () => {};
  let channel = channels.get(tournamentId);
  if (!channel) {
    channel = new TournamentChannel(tournamentId);
    channels.set(tournamentId, channel);
  }
  return channel.subscribe(topic, onUpdate);
}
