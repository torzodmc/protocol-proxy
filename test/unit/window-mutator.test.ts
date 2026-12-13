import { describe, expect, it } from 'vitest';
import { WindowAudit } from '../../src/audit/window-audit.js';
import { WindowMutator } from '../../src/mutator/window-mutator.js';

const STONE = { itemId: 1, itemCount: 16, addedComponentCount: 0, removedComponentCount: 0, components: [], removeComponents: [] };

function setup() {
  const audit = new WindowAudit({ version: '1.21.11' });
  const items = Array.from({ length: 46 }, () => ({ itemCount: 0 }));
  items[36] = STONE;
  audit.handleServerPacket('window_items', { windowId: 0, stateId: 4, items, carriedItem: { itemCount: 0 } });
  const mutator = new WindowMutator({ version: '1.21.11', audit });
  return { audit, mutator };
}

describe('WindowMutator', () => {
  it('builds a complete pickup prediction with the current stateId', () => {
    const { audit, mutator } = setup();
    const click = mutator.buildClick({ slot: 36, button: 0, mode: 0 });
    expect(click.data.stateId).toBe(4);
    expect(click.data.mouseButton).toBe(0);
    expect(click.data.changedSlots).toEqual([{ location: 36, item: null }]);
    expect(click.data.cursorItem).toMatchObject({ itemId: 1, itemCount: 16 });
    audit.dispose();
  });

  it('reissues against the state produced by the first click (place-back)', () => {
    const { audit, mutator } = setup();
    const original = mutator.buildClick({ slot: 36, button: 0, mode: 0 });
    audit.handleClientPacket('window_click', original.data);

    const second = mutator.reissue(original.data);
    expect(second).not.toBeNull();
    expect(second!.data.changedSlots).toEqual([
      { location: 36, item: expect.objectContaining({ itemId: 1, itemCount: 16 }) },
    ]);
    expect(second!.data.cursorItem).toBeNull();
    audit.dispose();
  });

  it('simulates drop-one', () => {
    const { audit, mutator } = setup();
    const prediction = mutator.simulate({ slot: 36, mode: 4, button: 0 });
    expect(prediction.changedSlots[0]?.item).toMatchObject({ itemCount: 15 });
    audit.dispose();
  });

  it('refuses to predict component-bearing items as empty hashes', () => {
    const audit = new WindowAudit({ version: '1.21.11' });
    const items: Array<Record<string, unknown>> = Array.from({ length: 46 }, () => ({
      itemCount: 0,
    }));
    items[36] = {
      itemId: 1,
      itemCount: 1,
      addedComponentCount: 0,
      removedComponentCount: 0,
      components: [{ type: 'minecraft:custom_name', data: { text: 'Named stone' } }],
      removeComponents: [],
    };
    audit.handleServerPacket('window_items', {
      windowId: 0,
      stateId: 4,
      items,
      carriedItem: { itemCount: 0 },
    });
    const mutator = new WindowMutator({ version: '1.21.11', audit });

    expect(() => mutator.buildClick({ slot: 36, button: 0, mode: 0 })).toThrow(
      /Component hashing is unavailable/,
    );
    audit.dispose();
  });

  it('rejects unsupported simulation modes', () => {
    const { audit, mutator } = setup();
    expect(mutator.validate({ slot: 36, mode: 1 }).valid).toBe(false);
    audit.dispose();
  });
});
