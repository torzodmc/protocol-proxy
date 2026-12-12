const CHAT_PACKETS = new Set(['chat', 'chat_message', 'system_chat', 'player_chat']);
const CHAT_FIELDS = new Set(['message', 'content', 'formattedMessage', 'plainMessage', 'unsignedContent']);
const SENSITIVE_FIELDS = new Set(['signature', 'signatureV2', 'textures', 'skin', 'profileKey', 'publicKey', 'token', 'accessToken', 'password', 'secret']);

export interface RedactionResult {
  data: unknown;
  redacted: boolean;
}

function marker(value: unknown): Record<string, unknown> {
  let bytes: number;
  try {
    bytes = Buffer.isBuffer(value) ? value.length : JSON.stringify(value)?.length ?? 0;
  } catch {
    bytes = 0;
  }
  return { $redacted: true, bytes };
}

function walk(value: unknown, chatPacket: boolean, state: { redacted: boolean }): unknown {
  if (Array.isArray(value)) return value.map((entry) => walk(entry, chatPacket, state));
  if (value === null || typeof value !== 'object' || Buffer.isBuffer(value) || value instanceof Date) {
    return value;
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_FIELDS.has(key) || (chatPacket && CHAT_FIELDS.has(key))) {
      state.redacted = true;
      result[key] = marker(entry);
    } else {
      result[key] = walk(entry, chatPacket, state);
    }
  }
  return result;
}

export function redactPacketData(name: string, data: unknown, enabled = true): RedactionResult {
  if (!enabled) return { data, redacted: false };
  const state = { redacted: false };
  const redacted = walk(data, CHAT_PACKETS.has(name), state);
  return { data: redacted, redacted: state.redacted };
}
