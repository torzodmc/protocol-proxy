export const ErrorCode = {
  ConfigInvalid: 'PP_CONFIG_INVALID',
  RuleInvalid: 'PP_RULE_INVALID',
  VersionUnsupported: 'PP_VERSION_UNSUPPORTED',
  VersionMismatch: 'PP_VERSION_MISMATCH',
  UpstreamConnect: 'PP_UPSTREAM_CONNECT',
  UpstreamAuth: 'PP_UPSTREAM_AUTH',
  DownstreamLogin: 'PP_DOWNSTREAM_LOGIN',
  PacketDecode: 'PP_PACKET_DECODE',
  PacketEncode: 'PP_PACKET_ENCODE',
  QueueOverflow: 'PP_QUEUE_OVERFLOW',
  JournalIo: 'PP_JOURNAL_IO',
  ContractInvalid: 'PP_CONTRACT_INVALID',
  ReplayInvalid: 'PP_REPLAY_INVALID',
  PluginLoad: 'PP_PLUGIN_LOAD',
  AuditState: 'PP_AUDIT_STATE',
  MutatorInvalid: 'PP_MUTATOR_INVALID',
  NotImplemented: 'PP_NOT_IMPLEMENTED',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ProxyErrorOptions {
  details?: Record<string, unknown>;
  sessionId?: string;
  cause?: unknown;
}

export class ProxyError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly sessionId: string | undefined;

  constructor(code: ErrorCode, message: string, options: ProxyErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ProxyError';
    this.code = code;
    this.details = options.details;
    this.sessionId = options.sessionId;
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details,
      sessionId: this.sessionId,
    };
  }
}

export function isProxyError(error: unknown): error is ProxyError {
  return error instanceof ProxyError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function exitCodeForError(error: unknown): number {
  if (!isProxyError(error)) return 1;
  switch (error.code) {
    case ErrorCode.ConfigInvalid:
    case ErrorCode.RuleInvalid:
    case ErrorCode.ContractInvalid:
    case ErrorCode.ReplayInvalid:
      return 2;
    case ErrorCode.VersionUnsupported:
    case ErrorCode.VersionMismatch:
      return 3;
    case ErrorCode.UpstreamConnect:
    case ErrorCode.UpstreamAuth:
      return 4;
    default:
      return 1;
  }
}
