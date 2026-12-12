import { EventEmitter } from 'node:events';

export type EventMap = Record<string, (...args: any[]) => void>;

/** A small typed facade over Node's EventEmitter, using composition for type safety. */
export class TypedEmitter<Events extends EventMap> {
  private readonly emitter = new EventEmitter();

  on<Event extends keyof Events>(event: Event, listener: Events[Event]): this {
    this.emitter.on(event as string, listener);
    return this;
  }

  once<Event extends keyof Events>(event: Event, listener: Events[Event]): this {
    this.emitter.once(event as string, listener);
    return this;
  }

  off<Event extends keyof Events>(event: Event, listener: Events[Event]): this {
    this.emitter.off(event as string, listener);
    return this;
  }

  emit<Event extends keyof Events>(event: Event, ...args: Parameters<Events[Event]>): boolean {
    return this.emitter.emit(event as string, ...args);
  }

  listenerCount(event: keyof Events): number {
    return this.emitter.listenerCount(event as string);
  }

  removeAllListeners(event?: keyof Events): this {
    if (event === undefined) this.emitter.removeAllListeners();
    else this.emitter.removeAllListeners(event as string);
    return this;
  }
}
