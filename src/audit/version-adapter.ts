import { getMinecraftData } from '../protocol/versions.js';
import type { NormalizedClick } from './types.js';

export interface WindowPacketAdapter {
  version: string;
  supportsActionId: boolean;
  supportsStateId: boolean;
  supportsChangedSlots: boolean;
  supportsCursorItem: boolean;
  supportsTransactions: boolean;
  buttonField: 'button' | 'mouseButton';
  openWindowPackets: string[];
  closeWindowPackets: string[];
}

export function createWindowAdapter(version: string): WindowPacketAdapter {
  const data = getMinecraftData(version);
  const clickSchema = data.protocol.play.toServer.types.packet_window_click as
    | [string, Array<{ name: string }>]
    | undefined;
  const fields = new Set((clickSchema?.[1] ?? []).map((field) => field.name));
  const clientTypes = data.protocol.play.toClient.types as Record<string, unknown>;

  return {
    version,
    supportsActionId: fields.has('action'),
    supportsStateId: fields.has('stateId'),
    supportsChangedSlots: fields.has('changedSlots'),
    supportsCursorItem: fields.has('cursorItem'),
    supportsTransactions: 'packet_transaction' in clientTypes || 'packet_confirm_transaction' in clientTypes,
    buttonField: fields.has('mouseButton') ? 'mouseButton' : 'button',
    openWindowPackets: ['open_window', 'window_open'],
    closeWindowPackets: ['close_window', 'window_close'],
  };
}

export function normalizeClick(data: unknown): NormalizedClick {
  const click = (data ?? {}) as Record<string, unknown>;
  return {
    windowId: Number(click.windowId ?? 0),
    slot: Number(click.slot ?? -1),
    button: Number(click.button ?? click.mouseButton ?? 0),
    mode: Number(click.mode ?? 0),
    actionId: click.action === undefined ? undefined : Number(click.action),
    stateId: click.stateId === undefined ? undefined : Number(click.stateId),
    changedSlots: click.changedSlots as NormalizedClick['changedSlots'],
    cursorItem: click.cursorItem as NormalizedClick['cursorItem'],
  };
}
