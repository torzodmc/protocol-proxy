import type { PacketMeta } from 'minecraft-protocol';
import type { Direction } from '../config/schema.js';

export type { Direction, PacketMeta };

export const FILTERED_C2S = new Set([
  'set_protocol',
  'login_start',
  'encryption_begin',
  'login_acknowledged',
  'settings',
  'select_known_packs',
  'accept_code_of_conduct',
  'finish_configuration',
  'keep_alive',
]);

export const FILTERED_S2C = new Set([
  'encryption_begin',
  'compress',
  'success',
  'registry_data',
  'finish_configuration',
  'keep_alive',
  'set_compression',
  'login_plugin_request',
]);

export type PacketOrigin = 'network' | 'rule' | 'mutator' | 'replay';

export interface PacketEmission {
  name: string;
  data: unknown;
  dueAt: number;
  direction?: Direction | undefined;
  fromSeq?: number | undefined;
  copyIndex?: number | undefined;
  origin: PacketOrigin;
  ruleTrace?: Array<Record<string, unknown>> | undefined;
}

export interface InboundPacket {
  direction: Direction;
  name: string;
  state: string;
  data: unknown;
}
