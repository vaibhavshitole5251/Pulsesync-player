import type {
  ClientWsMessage,
  ServerWsMessage,
} from '../../shared/protocol';
import {
  computeNtpSample,
  estimateClockFromSamples,
  type ClockEstimate,
  type NtpSample,
} from '../../shared/syncMath';

export interface SyncTelemetry {
  estimate: ClockEstimate | null;
  recentSamples: NtpSample[];
  isBursting: boolean;
}

export interface WsClientCallbacks {
  onConnectionChange: (state: 'connecting' | 'connected' | 'reconnecting' | 'closed') => void;
  onMessage: (msg: ServerWsMessage) => void;
  onSyncUpdate: (telemetry: SyncTelemetry) => void;
}

const MAX_SAMPLE_WINDOW = 16;

/**
 * Reconnecting typed WebSocket client with built-in NTP-style clock sync runner.
 */
export class PulseSyncWsClient {
  private ws: WebSocket | null = null;
  private shouldReconnect = true;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private pingIntervalTimer: number | null = null;
  private burstTimer: number | null = null;

  private pingSeq = 0;
  private samples: NtpSample[] = [];
  private isBursting = false;
  private latestEstimate: ClockEstimate | null = null;

  constructor(
    private readonly roomCode: string,
    private readonly token: string,
    private readonly role: 'host' | 'participant',
    private readonly callbacks: WsClientCallbacks
  ) {}

  connect(): void {
    this.shouldReconnect = true;
    this.openSocket();
  }

  private openSocket(): void {
    if (!this.shouldReconnect) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;

    this.callbacks.onConnectionChange(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempt = 0;
      const hello: ClientWsMessage = {
        type: 'auth:hello',
        roomCode: this.roomCode,
        token: this.token,
        role: this.role,
      };
      ws.send(JSON.stringify(hello));
      this.callbacks.onConnectionChange('connected');
      // Drop stale pre-disconnect samples so reconnect converges on the live RTT/offset immediately
      if (this.samples.length > 0 && this.reconnectAttempt === 0) {
        this.samples = [];
        this.latestEstimate = null;
      }
      // Kick off rapid initial NTP burst & periodic refresh
      this.runClockSyncBurst(8, 80);
      this.startPeriodicSync();
    };

    ws.onmessage = (event) => {
      const t3 = performance.now(); // Stamp immediately on arrival
      let msg: ServerWsMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerWsMessage;
      } catch {
        return;
      }

      if (msg.type === 'sync:pong') {
        const sample = computeNtpSample(msg.seq, msg.t0, msg.t1, msg.t2, t3);
        this.samples = [...this.samples.slice(-(MAX_SAMPLE_WINDOW - 1)), sample];
        const est = estimateClockFromSamples(this.samples, t3);
        if (est) {
          this.latestEstimate = est;
        }
        this.callbacks.onSyncUpdate({
          estimate: this.latestEstimate,
          recentSamples: this.samples,
          isBursting: this.isBursting,
        });
        return;
      }

      if (msg.type === 'room:closed') {
        this.shouldReconnect = false;
      }

      this.callbacks.onMessage(msg);
    };

    ws.onclose = () => {
      this.stopSyncTimers();
      if (this.ws === ws) {
        this.ws = null;
      }
      if (!this.shouldReconnect) {
        this.callbacks.onConnectionChange('closed');
        return;
      }
      this.reconnectAttempt += 1;
      const delayMs = Math.min(8000, 600 * Math.pow(1.5, Math.min(6, this.reconnectAttempt)));
      this.callbacks.onConnectionChange('reconnecting');
      this.reconnectTimer = window.setTimeout(() => this.openSocket(), delayMs);
    };

    ws.onerror = () => {
      // onclose will trigger reconnect
    };
  }

  send(msg: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  runClockSyncBurst(count = 8, spacingMs = 120): void {
    if (this.burstTimer !== null) {
      window.clearInterval(this.burstTimer);
      this.burstTimer = null;
    }
    this.isBursting = true;
    this.callbacks.onSyncUpdate({
      estimate: this.latestEstimate,
      recentSamples: this.samples,
      isBursting: true,
    });

    let sent = 0;
    const sendOne = () => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        this.finishBurst();
        return;
      }
      this.pingSeq += 1;
      this.send({
        type: 'sync:ping',
        seq: this.pingSeq,
        t0: performance.now(),
      });
      sent += 1;
      if (sent >= count) {
        this.finishBurst();
      }
    };

    sendOne();
    if (count > 1) {
      this.burstTimer = window.setInterval(sendOne, spacingMs);
    }
  }

  private finishBurst(): void {
    if (this.burstTimer !== null) {
      window.clearInterval(this.burstTimer);
      this.burstTimer = null;
    }
    this.isBursting = false;
    this.callbacks.onSyncUpdate({
      estimate: this.latestEstimate,
      recentSamples: this.samples,
      isBursting: false,
    });
  }

  private startPeriodicSync(): void {
    if (this.pingIntervalTimer !== null) {
      window.clearInterval(this.pingIntervalTimer);
    }
    this.pingIntervalTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.isBursting) {
        this.pingSeq += 1;
        this.send({
          type: 'sync:ping',
          seq: this.pingSeq,
          t0: performance.now(),
        });
      }
    }, 4000);
  }

  private stopSyncTimers(): void {
    if (this.pingIntervalTimer !== null) {
      window.clearInterval(this.pingIntervalTimer);
      this.pingIntervalTimer = null;
    }
    if (this.burstTimer !== null) {
      window.clearInterval(this.burstTimer);
      this.burstTimer = null;
    }
    this.isBursting = false;
  }

  disconnect(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopSyncTimers();
    if (this.ws) {
      this.ws.close(1000, 'Client left room');
      this.ws = null;
    }
  }
}
