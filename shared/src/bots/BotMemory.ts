import type { Vec3 } from "../types";

/**
 * How we know. `seen`: with our own eyes. `hurt`: they shot us from somewhere.
 * `told`: a teammate sees them. `heard`: footsteps or a gunshot, no idea whose.
 */
export type ContactKind = "seen" | "hurt" | "told" | "heard";

/** Where an enemy was, as far as we know. */
export interface Contact {
  kind: ContactKind;
  /** Whom; null for a noise. */
  id: string | null;
  position: Vec3;
  /** When this was last true, room clock ms. */
  at: number;
}

/** How long a contact is worth anything, ms. */
const FADES_AFTER: Record<ContactKind, number> = { seen: 9000, hurt: 7000, told: 3000, heard: 5000 };
/** What we saw ourselves is not overruled by something vaguer for this long, ms. */
const SURE_FOR = 1500;
/** A noise this close to an enemy we know about is that enemy, metres. */
const SAME_PLACE = 5;

/** What one bot remembers about the enemies it cannot see right now. */
export class BotMemory {
  private readonly people = new Map<string, Contact>();
  private noise: Contact | null = null;

  note(kind: Exclude<ContactKind, "heard">, id: string, position: Vec3, now: number): void {
    const known = this.people.get(id);
    if (known?.kind === "seen" && kind !== "seen" && now - known.at < SURE_FOR) return;
    this.people.set(id, { kind, id, position: { ...position }, at: now });
  }

  hear(position: Vec3, now: number): void {
    for (const { position: p, at } of this.people.values()) {
      if (now - at < SURE_FOR && Math.hypot(p.x - position.x, p.z - position.z) < SAME_PLACE) return;
    }
    this.noise = { kind: "heard", id: null, position: { ...position }, at: now };
  }

  recall(id: string, now: number): Contact | null {
    const contact = this.people.get(id);
    return contact && !faded(contact, now) ? contact : null;
  }

  /** Everything not yet forgotten. */
  contacts(now: number): Contact[] {
    const all = [...this.people.values(), ...(this.noise ? [this.noise] : [])];
    return all.filter((contact) => !faded(contact, now));
  }

  forget(contact: Pick<Contact, "id">): void {
    if (contact.id === null) this.noise = null;
    else this.people.delete(contact.id);
  }

  clear(): void {
    this.people.clear();
    this.noise = null;
  }
}

const faded = ({ kind, at }: Contact, now: number): boolean => now - at > FADES_AFTER[kind];
