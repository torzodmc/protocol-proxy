import { createWriteStream, createReadStream, mkdirSync, unlinkSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { basename, join } from 'node:path';
import type { Logger } from 'pino';
import type { ProxyConfig, Direction } from '../config/schema.js';
import { isoNow } from '../core/time.js';
import { shortId } from '../core/ids.js';
import { encodeJournalValue } from './codec.js';
import { redactPacketData } from './redact.js';
import {
  JOURNAL_SCHEMA,
  JOURNAL_SCHEMA_VERSION,
  type JournalHeader,
  type JournalRecord,
} from './schema.js';

export interface JournalWriterOptions {
  config: ProxyConfig['journal'];
  sessionId: string;
  minecraftVersion: string;
  protocolVersion: number;
  downstream: Record<string, unknown>;
  upstream: Record<string, unknown>;
  labels: Record<string, string>;
  logger: Logger;
}

function timestamp(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export class JournalWriter {
  readonly sessionId: string;
  private readonly options: JournalWriterOptions;
  private readonly logger: Logger;
  private stream: WriteStream | null = null;
  private pending: Promise<void> = Promise.resolve();
  private sequence = 0;
  private part = 1;
  private bytes = 0;
  private records = 0;
  private closed = false;
  private failed = false;
  private currentPath = '';
  private continuationOf: string | null = null;
  private startedAt = isoNow();
  private elapsed = () => 0;

  constructor(options: JournalWriterOptions) {
    this.options = options;
    this.sessionId = options.sessionId;
    this.logger = options.logger.child({ component: 'journal', sessionId: this.sessionId });
  }

  get path(): string {
    return this.currentPath;
  }

  get recordCount(): number {
    return this.records;
  }

  start(elapsed: () => number): void {
    this.elapsed = elapsed;
    mkdirSync(this.options.config.dir, { recursive: true });
    this.openNextStream();
    this.enqueue(async () => this.writeLine(this.header()));
    this.marker('session_start', {});
  }

  packet(input: {
    seq: number;
    direction: Direction;
    state: string;
    name: string;
    data: unknown;
  }): void {
    if (!this.accepting()) return;
    this.observeSeq(input.seq);
    if (this.options.config.capture.inbound === false) return;
    const redaction = redactPacketData(input.name, input.data, this.options.config.redact);
    this.enqueue(async () =>
      this.writeLine({
        type: 'packet',
        seq: input.seq,
        t: this.elapsed(),
        dir: input.direction,
        state: input.state,
        name: input.name,
        data: encodeJournalValue(redaction.data),
        redacted: redaction.redacted,
      }),
    );
  }

  forward(input: {
    direction: Direction;
    name: string;
    data: unknown;
    fromSeq?: number | undefined;
    copyIndex?: number | undefined;
    origin: string;
    ruleTrace?: Array<Record<string, unknown>> | undefined;
  }): void {
    if (!this.accepting() || this.options.config.capture.forwards === false) return;
    const seq = this.nextSeq();
    const redaction = redactPacketData(input.name, input.data, this.options.config.redact);
    this.enqueue(async () =>
      this.writeLine({
        type: 'forward',
        seq,
        t: this.elapsed(),
        dir: input.direction,
        state: 'play',
        name: input.name,
        emissionId: `em-${seq}`,
        from: input.fromSeq,
        copyIndex: input.copyIndex,
        data: input.fromSeq === undefined ? encodeJournalValue(redaction.data) : null,
        origin: input.origin,
        ruleTrace: input.ruleTrace ?? [],
        redacted: redaction.redacted,
      }),
    );
  }

  marker(name: string, data: unknown): void {
    if (!this.accepting()) return;
    this.enqueue(async () =>
      this.writeLine({ type: 'marker', seq: this.nextSeq(), t: this.elapsed(), name, data: encodeJournalValue(data) }),
    );
  }

  audit(event: string, data: unknown, windowId?: number): void {
    if (!this.accepting() || this.options.config.capture.audit === false) return;
    this.enqueue(async () =>
      this.writeLine({ type: 'audit', seq: this.nextSeq(), t: this.elapsed(), event, windowId, data: encodeJournalValue(data) }),
    );
  }

  async close(reason: string, metrics: Record<string, unknown> = {}): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.pending;
    if (!this.failed && this.stream) {
      await this.writeLine({
        type: 'footer',
        seq: this.nextSeq(),
        t: this.elapsed(),
        endedAt: isoNow(),
        reason,
        counts: { records: this.records },
        metrics,
      });
    }
    await this.endStream();
  }

  private accepting(): boolean {
    return !this.closed && !this.failed;
  }

  private observeSeq(seq: number): void {
    this.sequence = Math.max(this.sequence, seq);
  }

  private nextSeq(): number {
    this.sequence += 1;
    return this.sequence;
  }

  private header(): JournalHeader {
    return {
      type: 'header',
      schema: JOURNAL_SCHEMA,
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      createdAt: this.startedAt,
      sessionId: this.sessionId,
      proxyVersion: '0.1.0',
      mode: 'protocol',
      minecraftVersion: this.options.minecraftVersion,
      protocolVersion: this.options.protocolVersion,
      part: this.part,
      continuationOf: this.continuationOf,
      downstream: this.options.downstream,
      upstream: this.options.upstream,
      capture: {
        inbound: this.options.config.capture.inbound,
        forwards: this.options.config.capture.forwards,
        audit: this.options.config.capture.audit,
        redact: this.options.config.redact,
      },
      rules: { files: [] },
      labels: this.options.labels,
    };
  }

  private fileName(): string {
    return this.options.config.filePattern
      .replace('{timestamp}', timestamp())
      .replace('{sessionId}', shortId(this.sessionId))
      .replace('{part}', String(this.part));
  }

  private openNextStream(): void {
    this.currentPath = join(this.options.config.dir, this.fileName());
    this.stream = createWriteStream(this.currentPath, { flags: 'w', encoding: 'utf8' });
    this.stream.on('error', (error) => {
      this.failed = true;
      this.logger.error({ err: error }, 'journal stream error');
    });
    this.bytes = 0;
  }

  private enqueue(task: () => Promise<void>): void {
    this.pending = this.pending
      .then(task)
      .catch((error: unknown) => {
        this.failed = true;
        this.logger.error({ err: error }, 'journal write failed');
      });
  }

  private async writeLine(record: JournalRecord): Promise<void> {
    if (!this.stream || this.failed) return;
    const line = `${JSON.stringify(record)}\n`;
    const stream = this.stream;
    await new Promise<void>((resolve, reject) => {
      stream.write(line, (error) => (error ? reject(error) : resolve()));
    });
    this.bytes += Buffer.byteLength(line);
    this.records += 1;

    if (this.bytes >= this.options.config.rotate.bytes && record.type !== 'footer') {
      await this.rotate();
    }
  }

  private async rotate(): Promise<void> {
    const previous = this.currentPath;
    await this.writeLine({
      type: 'footer',
      seq: this.nextSeq(),
      t: this.elapsed(),
      endedAt: isoNow(),
      reason: 'rotation',
      counts: { records: this.records },
      metrics: {},
    });
    await this.endStream();
    this.part += 1;
    this.continuationOf = basename(previous);
    this.openNextStream();
    await this.writeLine(this.header());
  }

  private async endStream(): Promise<void> {
    const stream = this.stream;
    this.stream = null;
    if (!stream) return;
    await new Promise<void>((resolve) => stream.end(() => resolve()));
    if (this.options.config.gzipOnClose) {
      const gzPath = `${this.currentPath}.gz`;
      await pipeline(createReadStream(this.currentPath), createGzip(), createWriteStream(gzPath));
      unlinkSync(this.currentPath);
      this.currentPath = gzPath;
    }
  }
}
