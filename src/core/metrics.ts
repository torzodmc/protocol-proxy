import type { Direction } from '../config/schema.js';

export interface MetricsSnapshot {
  activeSessions: number;
  totalSessions: number;
  bytesC2S: number;
  bytesS2C: number;
  packetsC2S: number;
  packetsS2C: number;
  forwards: number;
  drops: number;
  errors: number;
}

export class MetricsRegistry {
  private activeSessions = 0;
  private totalSessions = 0;
  private bytesC2S = 0;
  private bytesS2C = 0;
  private packetsC2S = 0;
  private packetsS2C = 0;
  private forwards = 0;
  private drops = 0;
  private errors = 0;

  sessionStarted(): void {
    this.activeSessions += 1;
    this.totalSessions += 1;
  }

  sessionEnded(): void {
    this.activeSessions = Math.max(0, this.activeSessions - 1);
  }

  addBytes(direction: Direction, bytes: number): void {
    if (direction === 'c2s') this.bytesC2S += bytes;
    else this.bytesS2C += bytes;
  }

  packet(direction: Direction): void {
    if (direction === 'c2s') this.packetsC2S += 1;
    else this.packetsS2C += 1;
  }

  forward(): void {
    this.forwards += 1;
  }

  drop(): void {
    this.drops += 1;
  }

  error(): void {
    this.errors += 1;
  }

  snapshot(): MetricsSnapshot {
    return {
      activeSessions: this.activeSessions,
      totalSessions: this.totalSessions,
      bytesC2S: this.bytesC2S,
      bytesS2C: this.bytesS2C,
      packetsC2S: this.packetsC2S,
      packetsS2C: this.packetsS2C,
      forwards: this.forwards,
      drops: this.drops,
      errors: this.errors,
    };
  }
}
