import type { HassEntity } from '../types';
import { createKeyedListeners, type Listener } from '../../internal/listeners';
import { hassStore } from './hassStore';

// What the user asked for, until Home Assistant agrees.
//
// A tap or a drag shows its result at once (the "wish"). The wish stays until
// the entity reports it, the service call fails, or HA had enough time to
// answer; from then on the entity's own value counts again. It is kept here and
// not in the component, so two controls of the same lamp move together.

/** The finger rests this long while dragging: send what it points at. */
export const REST_MS = 200;
/** HA accepted the call. After this long, believe what the entity says. */
export const SETTLE_MS = 2_500;
/** No answer to the call at all, e.g. because the connection broke. */
export const LOST_MS = 15_000;
/** Longest wait for a device that reports it is still moving. */
export const BUSY_MS = 120_000;
/** How long an error stays readable. */
export const ERROR_MS = 8_000;

export type ControlValue = string | number | boolean | readonly number[];

/** One thing about an entity that can be operated, e.g. a light's brightness. */
export interface ControlField<T extends ControlValue = ControlValue> {
  id: string;
  read(entity: HassEntity | undefined): T | undefined;
  send(entityId: string, value: T): Promise<unknown>;
  /** Devices round. A reported number this close to the wish confirms it. */
  tolerance?(entity: HassEntity | undefined): number;
  /** The device is on its way (a cover that is opening), so keep waiting. */
  busy?(entity: HassEntity | undefined): boolean;
  /** Fields whose open wishes this one makes meaningless. */
  clears?: readonly string[];
}

export interface ControlState<T extends ControlValue = ControlValue> {
  /** Shown instead of the entity's value. */
  readonly wish?: T;
  /** A finger is on the control. */
  readonly active: boolean;
  /** Sent, but not confirmed yet. */
  readonly pending: boolean;
  readonly error?: string;
}

interface Entry {
  readonly entityId: string;
  readonly field: ControlField;
  state: ControlState;
  /** The latest call; the answers to older ones no longer matter. */
  call: number;
  /** Last value sent during this drag. */
  sent?: ControlValue;
  sentAt: number;
  /** What the entity reported when that was sent. */
  before?: ControlValue;
  rest?: ReturnType<typeof setTimeout>;
  wait?: ReturnType<typeof setTimeout>;
  unsubscribe?: () => void;
}

type Wish = readonly [field: ControlField, value: ControlValue];

const IDLE: ControlState = { active: false, pending: false };

/** `unknown` is fine: a cover that never reported can still be opened. */
export function isControllable(entity: HassEntity | undefined): boolean {
  return !!entity && entity.state !== 'unavailable';
}

function same(a: ControlValue | undefined, b: ControlValue, tolerance = 0): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tolerance + 1e-6;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) <= tolerance);
  }
  return a === b;
}

/** HA rejects with a plain `{ code, message }`, not with an Error. */
function messageOf(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message ? message : 'Befehl fehlgeschlagen';
}

class ControlStore {
  private entries = new Map<string, Entry>();
  private listeners = createKeyedListeners();
  private calls = 0;

  private keyOf = (entityId: string, fieldId: string): string => `${entityId}/${fieldId}`;

  subscribe = (entityId: string, fieldId: string, listener: Listener): (() => void) => {
    const key = this.keyOf(entityId, fieldId);
    const unsubscribe = this.listeners.subscribe(key, listener);
    return () => {
      unsubscribe();
      // The control left the screen under the finger, so nobody will tell us
      // that it lifted.
      const entry = this.entries.get(key);
      if (entry?.state.active && this.listeners.size(key) === 0) this.drop(entry);
    };
  };

  get = <T extends ControlValue>(entityId: string, fieldId: string): ControlState<T> =>
    (this.entries.get(this.keyOf(entityId, fieldId))?.state ?? IDLE) as ControlState<T>;

  /** The finger moves. Sends once it rests, so a drag stays a few calls. */
  input = <T extends ControlValue>(entityId: string, field: ControlField<T>, value: T): void => {
    if (!isControllable(hassStore.getEntity(entityId))) return;
    const entry = this.entryFor(entityId, field);
    if (!entry.state.active) entry.sent = undefined;
    clearTimeout(entry.rest);
    clearTimeout(entry.wait);
    this.forget(entityId, field.clears);
    this.update(entry, { wish: value, active: true, pending: entry.state.pending });
    entry.rest = setTimeout(() => {
      if (!same(entry.sent, value)) void this.transmit([entry], () => field.send(entityId, value));
    }, REST_MS);
  };

  /** The finger lifts. Resolves to `false` if HA refused; never rejects. */
  release = <T extends ControlValue>(entityId: string, field: ControlField<T>, value: T): Promise<boolean> => {
    const entry = this.entries.get(this.keyOf(entityId, field.id));
    if (!entry?.state.active) return this.commit(entityId, field, value);
    clearTimeout(entry.rest);

    if (entry.sent !== undefined && same(entry.sent, value)) {
      // Already on its way since the finger rested here.
      this.update(entry, { ...entry.state, wish: value, active: false });
      if (!this.confirm(entry)) this.wait(entry, entry.state.pending ? LOST_MS : SETTLE_MS);
      return Promise.resolve(true);
    }
    if (entry.sent === undefined && same(this.reported(entry), value)) {
      // Dragged back to where it was: nothing to do.
      this.drop(entry);
      return Promise.resolve(true);
    }
    return this.commit(entityId, field, value);
  };

  /** The drag turned out to be something else, e.g. scrolling. */
  cancel = (entityId: string, field: ControlField): void => {
    this.forget(entityId, [field.id]);
  };

  /** Ask for one value right away. */
  commit = <T extends ControlValue>(entityId: string, field: ControlField<T>, value: T): Promise<boolean> =>
    this.commitAll(entityId, [[field as unknown as ControlField, value]], () => field.send(entityId, value));

  /** Ask for several values with a single call. No wishes: just the call. */
  commitAll = (
    entityId: string,
    wishes: readonly Wish[],
    send: () => Promise<unknown>,
  ): Promise<boolean> => {
    if (!isControllable(hassStore.getEntity(entityId))) return Promise.resolve(false);
    const own = wishes.map(([field]) => field.id);
    const entries = wishes.map(([field, value]) => {
      this.forget(entityId, field.clears?.filter((id) => !own.includes(id)));
      const entry = this.entryFor(entityId, field);
      clearTimeout(entry.rest);
      this.update(entry, { wish: value, active: false, pending: true });
      return entry;
    });
    return this.transmit(entries, send);
  };

  /** Drop open wishes, e.g. the target of a cover that was stopped. */
  forget = (entityId: string, fieldIds: readonly string[] = []): void => {
    for (const id of fieldIds) {
      const entry = this.entries.get(this.keyOf(entityId, id));
      if (entry) this.drop(entry);
    }
  };

  private entryFor<T extends ControlValue>(entityId: string, field: ControlField<T>): Entry {
    const key = this.keyOf(entityId, field.id);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { entityId, field: field as unknown as ControlField, state: IDLE, call: 0, sentAt: 0 };
      this.entries.set(key, entry);
      const watched = entry;
      entry.unsubscribe = hassStore.subscribeEntity(entityId, () => this.confirm(watched));
    }
    return entry;
  }

  private async transmit(entries: readonly Entry[], send: () => Promise<unknown>): Promise<boolean> {
    const call = ++this.calls;
    for (const entry of entries) {
      entry.call = call;
      entry.sent = entry.state.wish;
      entry.sentAt = Date.now();
      entry.before = this.reported(entry);
      this.update(entry, { ...entry.state, pending: true, error: undefined });
      this.wait(entry, LOST_MS);
    }
    const current = () => entries.filter((e) => e.call === call && e.state.wish !== undefined);

    try {
      await send();
    } catch (error) {
      for (const entry of current()) {
        entry.sent = undefined;
        if (entry.state.active) this.update(entry, { ...entry.state, pending: false, error: messageOf(error) });
        else this.fail(entry, messageOf(error));
      }
      return false;
    }
    for (const entry of current()) {
      if (entry.state.active) this.update(entry, { ...entry.state, pending: false });
      else if (!this.confirm(entry)) this.wait(entry, SETTLE_MS);
    }
    return true;
  }

  private reported(entry: Entry): ControlValue | undefined {
    return entry.field.read(hassStore.getEntity(entry.entityId));
  }

  /** The entity says what was asked for: its own value takes over again. */
  private confirm(entry: Entry): boolean {
    const { wish, active } = entry.state;
    if (active || wish === undefined) return false;
    const entity = hassStore.getEntity(entry.entityId);
    if (isControllable(entity)) {
      const now = this.reported(entry);
      // Close is enough, but only for a new value: 40 % is not yet the 41 % asked for.
      const rounded = !same(now, entry.before ?? '') && same(now, wish, entry.field.tolerance?.(entity));
      if (!same(now, wish) && !rounded) return false;
    }
    this.drop(entry);
    return true;
  }

  private wait(entry: Entry, ms: number): void {
    clearTimeout(entry.wait);
    entry.wait = setTimeout(() => {
      if (entry.state.active) return;
      const moving = entry.field.busy?.(hassStore.getEntity(entry.entityId));
      if (moving && Date.now() - entry.sentAt < BUSY_MS) this.wait(entry, SETTLE_MS);
      else this.drop(entry);
    }, ms);
  }

  private fail(entry: Entry, error: string): void {
    clearTimeout(entry.rest);
    clearTimeout(entry.wait);
    this.update(entry, { active: false, pending: false, error });
    entry.wait = setTimeout(() => this.drop(entry), ERROR_MS);
  }

  private drop(entry: Entry): void {
    clearTimeout(entry.rest);
    clearTimeout(entry.wait);
    entry.unsubscribe?.();
    entry.state = IDLE;
    const key = this.keyOf(entry.entityId, entry.field.id);
    if (this.entries.get(key) === entry) this.entries.delete(key);
    this.listeners.notify(key);
  }

  private update(entry: Entry, state: ControlState): void {
    entry.state = state;
    this.listeners.notify(this.keyOf(entry.entityId, entry.field.id));
  }
}

export const controlStore = new ControlStore();
