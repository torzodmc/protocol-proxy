import { pino, type Logger } from 'pino';

export type LogFormat = 'auto' | 'json' | 'pretty';

export interface CreateLoggerOptions {
  level?: string;
  format?: LogFormat;
  pretty?: boolean;
}

const REDACT_PATHS = [
  'token',
  'accessToken',
  'password',
  'secret',
  'authorization',
  '*.token',
  '*.accessToken',
  '*.password',
  '*.secret',
  '*.authorization',
];

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const format = options.format ?? 'auto';
  const usePretty =
    options.pretty ?? (format === 'pretty' || (format === 'auto' && process.stdout.isTTY === true));

  const pinoOptions = {
    level: options.level ?? 'info',
    base: { component: 'protocol-proxy' },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  };

  if (usePretty) {
    return pino(
      pinoOptions,
      pino.transport({
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l' },
      }),
    );
  }

  return pino(pinoOptions);
}

export function sessionLogger(logger: Logger, sessionId: string): Logger {
  return logger.child({ sessionId });
}
