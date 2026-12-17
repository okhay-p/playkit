import Dexie, { type EntityTable } from "dexie";
import { z } from "zod";
import { associationSchema, playerCommandSchema } from "./protocol";
import { roomSchema, peerId, token } from "./signaling";
import { sessionSchema, type Session } from "../poker/model";
export function createSecret() {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
const endpoint = z.string().url();
export const hostSchema = roomSchema.extend({
  endpoint,
  sessionId: z.string(),
  peer: peerId,
  associations: z.array(associationSchema).max(10),
});
export type HostConfig = z.infer<typeof hostSchema>;
export const guestSchema = z.object({
  endpoint,
  room: token,
  invitation: token,
  peer: peerId,
  credential: token,
  name: z.string().trim().min(1).max(24),
  session: sessionSchema.nullable(),
  seat: z.string().nullable(),
  pending: playerCommandSchema.nullable(),
  requestedSeat: z.string().nullable().optional(),
});
export type GuestConfig = z.infer<typeof guestSchema>;
const db = new Dexie("playkit-connections") as Dexie & {
  settings: EntityTable<{ key: string; value: unknown }, "key">;
};
db.version(1).stores({ settings: "key" });
export async function readHost(): Promise<HostConfig | null> {
  const row = await db.settings.get("host");
  return row ? hostSchema.parse(row.value) : null;
}
// A durable slot belongs to one live document. Extra tabs use session storage,
// which browsers can clone, so those credentials need their own lock too.
// On insecure LAN origins Web Locks may be absent. Fall back to a BroadcastChannel
// probe plus localStorage lease (or an in-memory lock if neither API exists),
// and invoke onLost if a throttled live owner replies after the probe window.
const memoryLocks = new Set<string>();
const LEASE_MS = 5_000;
const HEARTBEAT_MS = 2_000;
function hasStorage() {
  try {
    return (
      typeof localStorage !== "undefined" &&
      typeof localStorage.getItem === "function" &&
      typeof localStorage.setItem === "function" &&
      typeof localStorage.removeItem === "function"
    );
  } catch {
    return false;
  }
}
function tryMemoryLock(key: string): (() => void) | null {
  if (memoryLocks.has(key)) return null;
  memoryLocks.add(key);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    memoryLocks.delete(key);
  };
}
function tryStorageLock(key: string): (() => void) | null {
  if (!hasStorage()) return tryMemoryLock(key);
  const leaseKey = "playkit-lock:" + key;
  const nonce = createSecret();
  try {
    const raw = localStorage.getItem(leaseKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { owner?: string; expires?: number };
      if (parsed.owner && (parsed.expires ?? 0) > Date.now()) return null;
    }
    const write = () =>
      localStorage.setItem(
        leaseKey,
        JSON.stringify({ owner: nonce, expires: Date.now() + LEASE_MS }),
      );
    write();
    let released = false;
    const heartbeat = setInterval(() => {
      try {
        write();
      } catch {}
    }, HEARTBEAT_MS);
    const release = () => {
      if (released) return;
      released = true;
      clearInterval(heartbeat);
      window.removeEventListener("pagehide", release);
      try {
        const cur = localStorage.getItem(leaseKey);
        if (cur && JSON.parse(cur).owner === nonce)
          localStorage.removeItem(leaseKey);
      } catch {}
    };
    window.addEventListener("pagehide", release);
    return release;
  } catch {
    return tryMemoryLock(key);
  }
}
function tryChannelLock(key: string, onLost?: () => void) {
  return new Promise<(() => void) | null>((resolve) => {
    const storageRelease = hasStorage() ? tryStorageLock(key) : undefined;
    if (storageRelease === null) {
      resolve(null);
      return;
    }
    const channel = new BroadcastChannel(key);
    const nonce = createSecret();
    let held = false;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(timer);
      window.removeEventListener("pagehide", release);
      channel.close();
      storageRelease?.();
      if (!held) resolve(null);
    };
    const timer = setTimeout(() => {
      held = true;
      resolve(release);
    }, 200);
    window.addEventListener("pagehide", release);
    channel.onmessage = ({ data }) => {
      if (data.denied === nonce) {
        const wasHeld = held;
        release();
        if (wasHeld) onLost?.();
      } else if (data.probe) {
        if (held || nonce < data.probe)
          channel.postMessage({ denied: data.probe });
        else release();
      }
    };
    channel.postMessage({ probe: nonce });
  });
}
function tryLock(key: string, onLost?: () => void) {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return new Promise<(() => void) | null>((resolve, reject) => {
      void navigator.locks
        .request(key, { ifAvailable: true }, (lock) => {
          if (!lock) return resolve(null);
          return new Promise<void>((release) => resolve(release));
        })
        .catch(reject);
    });
  }
  if (typeof BroadcastChannel !== "undefined")
    return tryChannelLock(key, onLost);
  return Promise.resolve(tryStorageLock(key));
}
export class GuestOwnership {
  private releaseSlot?: () => void;
  private releasePeer?: () => void;
  constructor(private key: string) {}

  // Reserve the shared persistence slot separately from the live signaling ID.
  // A duplicated tab may have inherited sessionStorage from its opener.
  async acquire(peer: string, fresh = false, onLost?: () => void) {
    this.release();
    if (fresh) sessionStorage.removeItem(this.key);
    let lost = false;
    let acquired = false;
    const handleLost = () => {
      if (lost) return;
      lost = true;
      this.release();
      if (acquired) onLost?.();
    };
    const release = await tryLock("playkit-peer:" + peer, handleLost);
    if (!release) return false;
    try {
      if (!sessionStorage.getItem(this.key)) {
        this.releaseSlot = (await tryLock(this.key, handleLost)) ?? undefined;
        if (lost || (!this.releaseSlot && !fresh)) {
          this.releaseSlot?.();
          this.releaseSlot = undefined;
          release();
          return false;
        }
      }
      if (lost) {
        release();
        return false;
      }
      this.releasePeer = release;
      acquired = true;
      return true;
    } catch (error) {
      release();
      throw error;
    }
  }
  async fresh(peer: string, onLost?: () => void) {
    if (!(await this.acquire(peer, true, onLost)))
      throw new Error("Could not reserve a new phone identity.");
  }
  get storage() {
    return this.releaseSlot ? localStorage : sessionStorage;
  }
  release() {
    this.releasePeer?.();
    this.releaseSlot?.();
    this.releasePeer = this.releaseSlot = undefined;
  }
}
const pokerKey = "playkit-poker-guest";
export const pokerOwner = new GuestOwnership(pokerKey);
export async function readGuest(): Promise<GuestConfig | null> {
  const raw = sessionStorage.getItem(pokerKey);
  const value = raw ? JSON.parse(raw) : (await db.settings.get("guest"))?.value;
  return value ? guestSchema.parse(value) : null;
}
export const saveHost = (value: HostConfig) =>
  db.settings.put({ key: "host", value });
export async function saveGuest(value: GuestConfig) {
  if (pokerOwner.storage === sessionStorage)
    sessionStorage.setItem(pokerKey, JSON.stringify(value));
  else await db.settings.put({ key: "guest", value });
}
export const eraseHost = () => db.settings.delete("host");
export async function eraseGuest() {
  if (pokerOwner.storage === sessionStorage)
    sessionStorage.removeItem(pokerKey);
  else await db.settings.delete("guest");
  pokerOwner.release();
}
export function invitationLink(
  config: Pick<HostConfig, "room" | "invitation">,
) {
  // Fragment credentials are not sent to the web host or included in Referer headers.
  return `${location.origin}/join#${config.room}.${config.invitation}`;
}
export function parseInvitation(fragment: string) {
  const parts = fragment.replace(/^#/, "").split(".");
  return z
    .object({ room: token, invitation: token })
    .parse({ room: parts[0], invitation: parts[1] });
}
export function publicSnapshot(session: Session): Session {
  return { ...session, undo: [], processed: [] };
}
