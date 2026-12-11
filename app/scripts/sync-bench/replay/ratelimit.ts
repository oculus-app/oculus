export interface CanvasArriveResult {
  allowed: boolean;
  remaining: number;
  cost: number;
}

export interface CanvasCompleteResult {
  remaining: number;
  cost: number;
}

export interface CanvasBucketStats {
  requests: number;
  throttled: number;
  minRemaining: number | null;
}

export class CanvasLeakyBucket {
  private level = 0;
  private lastMs: number | null = null;
  private requests = 0;
  private throttled = 0;
  private minRemaining: number | null = null;

  constructor(
    readonly capacity = 700,
    readonly leakPerSec = 10,
    readonly arrivalPenalty = 50,
  ) {}

  private leak(nowMs: number): void {
    if (this.lastMs === null) {
      this.lastMs = nowMs;
      return;
    }
    const elapsedSec = Math.max(0, (nowMs - this.lastMs) / 1000);
    this.level = Math.max(0, this.level - elapsedSec * this.leakPerSec);
    this.lastMs = nowMs;
  }

  private recordRemaining(remaining: number): void {
    this.minRemaining =
      this.minRemaining === null ? remaining : Math.min(this.minRemaining, remaining);
  }

  arrive(nowMs: number): CanvasArriveResult {
    this.leak(nowMs);
    this.requests += 1;
    if (this.level >= this.capacity) {
      this.throttled += 1;
      const remaining = Math.max(0, this.capacity - this.level);
      this.recordRemaining(remaining);
      return { allowed: false, remaining, cost: 0 };
    }
    this.level += this.arrivalPenalty;
    return {
      allowed: true,
      remaining: Math.max(0, this.capacity - this.level),
      cost: 0,
    };
  }

  complete(nowMs: number, recordedCost: number): CanvasCompleteResult {
    this.leak(nowMs);
    const cost = Number.isFinite(recordedCost) && recordedCost >= 0 ? recordedCost : 0.07;
    this.level = Math.max(0, this.level - this.arrivalPenalty + cost);
    const remaining = Math.max(0, this.capacity - this.level);
    this.recordRemaining(remaining);
    return { remaining, cost };
  }

  stats(): CanvasBucketStats {
    return {
      requests: this.requests,
      throttled: this.throttled,
      minRemaining: this.minRemaining,
    };
  }
}

export interface EdBucketStats {
  requests: number;
  throttled: number;
}

export class EdTokenBucket {
  private tokens: number;
  private lastMs: number | null = null;
  private requests = 0;
  private throttled = 0;

  constructor(
    readonly capacity = 240,
    readonly refillPerSec = 4.0,
  ) {
    this.tokens = capacity;
  }

  private refill(nowMs: number): void {
    if (this.lastMs === null) {
      this.lastMs = nowMs;
      return;
    }
    const elapsedSec = Math.max(0, (nowMs - this.lastMs) / 1000);
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.refillPerSec);
    this.lastMs = nowMs;
  }

  take(nowMs: number): { allowed: boolean; tokensAfter: number } {
    this.refill(nowMs);
    this.requests += 1;
    if (this.tokens < 1) {
      this.throttled += 1;
      return { allowed: false, tokensAfter: this.tokens };
    }
    this.tokens -= 1;
    return { allowed: true, tokensAfter: this.tokens };
  }

  stats(): EdBucketStats {
    return {
      requests: this.requests,
      throttled: this.throttled,
    };
  }
}

export class BandwidthCap {
  private nextReadyMs = 0;
  private readonly bytesPerMs: number;

  constructor(
    bandwidthMbps: number,
    private readonly scale: number,
  ) {
    // 1 Mbps = 1_000_000 bits/s = 125 bytes/ms.
    this.bytesPerMs = bandwidthMbps > 0 ? (bandwidthMbps * 1_000_000) / 8 / 1000 : 0;
  }

  reserve(bytes: number, nowMs: number): number {
    if (bytes <= 0 || this.bytesPerMs <= 0 || this.scale <= 0) {
      return nowMs;
    }
    const costMs = (bytes / this.bytesPerMs) * this.scale;
    const start = Math.max(nowMs, this.nextReadyMs);
    this.nextReadyMs = start + costMs;
    return this.nextReadyMs;
  }
}
