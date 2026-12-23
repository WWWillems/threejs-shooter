import { GRENADE, GRENADE_KINDS, GRENADE_LOADOUT, type GrenadeKind } from "./grenade";
import { WEAPONS, WEAPON_IDS, type WeaponId, type WeaponStats } from "./weapons";

/**
 * One weapon slot. `id` is null for an emptied slot (a dropped weapon leaves a
 * hole so the other slots keep their numbers). Times are milliseconds on the
 * clock the owner passes in: `performance.now()` for the local player, the
 * room clock for bots.
 */
export interface WeaponSlot {
  id: WeaponId | null;
  name: string;
  bulletsInMagazine: number;
  totalBullets: number;
  maxMagazineSize: number;
  /** Minimum seconds between shots. */
  fireRate: number;
  /** Seconds a reload takes. */
  reloadTime: number;
  isReloading: boolean;
  reloadStartedAt: number;
  /** Scheduled time of the last shot; see `FRAME_CARRY_MS`. */
  lastShotAt: number;
}

/** The three weapons everyone spawns with, in slot order. */
export const STARTING_WEAPON_IDS: readonly WeaponId[] = ["pistol", "rifle", "shotgun"];
/** Slots 1-7: the starting three plus the four loot weapons. */
export const MAX_WEAPON_SLOTS = WEAPON_IDS.length;

export const emptySlot = (): WeaponSlot => ({
  id: null,
  name: "Empty",
  bulletsInMagazine: 0,
  totalBullets: 0,
  maxMagazineSize: 0,
  fireRate: 0,
  reloadTime: 0,
  isReloading: false,
  reloadStartedAt: 0,
  lastShotAt: -Infinity,
});

/** A fresh slot from the shared stat table: full magazine and spawn reserve. */
export const slotFor = (stats: WeaponStats, reserve = stats.reserveAmmo): WeaponSlot => ({
  id: stats.id,
  name: stats.name,
  bulletsInMagazine: stats.magazineSize,
  totalBullets: reserve,
  maxMagazineSize: stats.magazineSize,
  fireRate: stats.fireRate,
  reloadTime: stats.reloadTime,
  isReloading: false,
  reloadStartedAt: 0,
  lastShotAt: -Infinity,
});

/** The spawn loadout, as a fresh mutable count per kind. */
export const startingThrowables = (): Record<GrenadeKind, number> =>
  Object.fromEntries(
    GRENADE_KINDS.map((kind) => [kind, GRENADE_LOADOUT[kind].start])
  ) as Record<GrenadeKind, number>;

/**
 * A held trigger is only looked at once per frame (or bot tick), so a shot goes
 * off a little after it was due. Up to this many ms late, the next shot is timed
 * from when this one was due, which keeps the average rate of fire correct.
 */
const FRAME_CARRY_MS = 35;

/**
 * Everything a player carries and the rules for using it: weapon slots with
 * magazines and reserves, ammo banked for weapons not yet owned, throwable
 * counts and the selected kind, fire-rate and reload timing, the throw
 * cooldown. Client-trusted (see ADR 0001), so it runs on the client for the
 * local player and inside the bot driver for bots, from this one source.
 *
 * Pure: no Three.js, no sockets. Every time-dependent method takes `now` in
 * milliseconds on the caller's clock.
 */
export class Inventory {
  readonly slots: WeaponSlot[];
  selected = 0;
  /** Ammo picked up for weapons we do not carry yet; paid out on acquisition. */
  readonly banked = new Map<WeaponId, number>();
  readonly throwables: Record<GrenadeKind, number>;
  /** Which throwable a throw uses next. */
  grenadeKind: GrenadeKind = "frag";
  lastThrowAt = -Infinity;

  constructor(slots: WeaponSlot[] = STARTING_WEAPON_IDS.map((id) => slotFor(WEAPONS[id]))) {
    this.slots = slots;
    this.throwables = startingThrowables();
  }

  get current(): WeaponSlot {
    return this.slots[this.selected];
  }

  // ---- Weapons -----------------------------------------------------------

  /** Whether the trigger would fire right now (a living, combat-allowed owner assumed). */
  canShoot(now: number): boolean {
    const weapon = this.current;
    if (weapon.id === null || weapon.isReloading) return false;
    if (weapon.bulletsInMagazine <= 0) return false;
    return now - weapon.lastShotAt >= weapon.fireRate * 1000;
  }

  /** Fire one shot if allowed: spends a round and starts the fire-rate window. */
  shoot(now: number): boolean {
    if (!this.canShoot(now)) return false;
    const weapon = this.current;
    const due = weapon.lastShotAt + weapon.fireRate * 1000;
    weapon.lastShotAt = now - due <= FRAME_CARRY_MS ? due : now;
    weapon.bulletsInMagazine -= 1;
    return true;
  }

  canReload(): boolean {
    const weapon = this.current;
    if (weapon.id === null || weapon.isReloading) return false;
    if (weapon.bulletsInMagazine >= weapon.maxMagazineSize) return false;
    return weapon.totalBullets > 0;
  }

  startReload(now: number): boolean {
    if (!this.canReload()) return false;
    const weapon = this.current;
    weapon.isReloading = true;
    weapon.reloadStartedAt = now;
    return true;
  }

  /** 0 when not reloading, else progress in (0, 1]. */
  reloadFraction(now: number): number {
    const weapon = this.current;
    if (!weapon.isReloading || weapon.reloadTime <= 0) return 0;
    return Math.min(1, Math.max(0.001, (now - weapon.reloadStartedAt) / (weapon.reloadTime * 1000)));
  }

  reloadDue(now: number): boolean {
    const weapon = this.current;
    return weapon.isReloading && now - weapon.reloadStartedAt >= weapon.reloadTime * 1000;
  }

  /** Move rounds from the reserve into the magazine and end the reload. */
  finishReload(): void {
    const weapon = this.current;
    const needed = weapon.maxMagazineSize - weapon.bulletsInMagazine;
    const moved = Math.min(needed, weapon.totalBullets);
    weapon.bulletsInMagazine += moved;
    weapon.totalBullets -= moved;
    weapon.isReloading = false;
  }

  /** Finish the reload if its time is up. Returns whether it finished this call. */
  updateReload(now: number): boolean {
    if (!this.reloadDue(now)) return false;
    this.finishReload();
    return true;
  }

  /** Death interrupts every reload in progress. */
  cancelReloads(): void {
    for (const slot of this.slots) slot.isReloading = false;
  }

  /**
   * Select slot `index`. Returns true if the selection changed. Putting a weapon
   * away abandons its reload; otherwise it would finish in the holster.
   */
  select(index: number): boolean {
    if (index < 0 || index >= this.slots.length || index === this.selected) return false;
    this.current.isReloading = false;
    this.selected = index;
    return true;
  }

  /** The next non-empty slot in `direction`, or -1 if there is no other. */
  nextOccupied(direction: -1 | 1): number {
    const count = this.slots.length;
    for (let step = 1; step <= count; step++) {
      const index = (this.selected + direction * step + count) % count;
      if (this.slots[index].id !== null) return index;
    }
    return -1;
  }

  /** Slot index of weapon `id` (or of the first empty slot for `null`), -1 if none. */
  indexOf(id: WeaponId | null): number {
    return this.slots.findIndex((slot) => slot.id === id);
  }

  has(id: WeaponId): boolean {
    return this.indexOf(id) >= 0;
  }

  /**
   * Ammo for `id`: into that weapon's reserve if carried, else banked until
   * the weapon is acquired. Ammo never crosses weapons.
   */
  addAmmo(id: WeaponId, amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const index = this.indexOf(id);
    if (index >= 0) this.slots[index].totalBullets += amount;
    else this.banked.set(id, (this.banked.get(id) ?? 0) + amount);
  }

  /**
   * A crate weapon: a loaded magazine plus `reserve` rounds (the weapon's
   * `ammoPickup` by default). A duplicate becomes matching ammo instead.
   * Selects the weapon unless told otherwise, as picking a gun up puts it in
   * your hands. Returns the slot index holding the weapon.
   */
  grantWeapon(
    id: WeaponId,
    reserve = WEAPONS[id].ammoPickup,
    select = true
  ): { index: number; duplicate: boolean; selected: boolean } {
    const existing = this.indexOf(id);
    let index = existing;
    let duplicate = true;
    if (existing >= 0) {
      this.addAmmo(id, reserve + WEAPONS[id].magazineSize);
    } else {
      const slot = slotFor(WEAPONS[id], reserve + (this.banked.get(id) ?? 0));
      this.banked.delete(id);
      index = this.place(slot);
      duplicate = false;
    }
    const selected = select ? this.select(index) : false;
    return { index, duplicate, selected };
  }

  /**
   * A weapon picked back up off the ground with the rounds it was dropped
   * with. A duplicate becomes ammo. Returns the slot index, or -1 when every
   * slot is taken.
   */
  addWeapon(id: WeaponId, bulletsInMagazine: number, totalBullets: number): number {
    const existing = this.indexOf(id);
    if (existing >= 0) {
      this.addAmmo(id, bulletsInMagazine + totalBullets);
      return existing;
    }
    if (this.indexOf(null) < 0 && this.slots.length >= MAX_WEAPON_SLOTS) return -1;
    const slot = slotFor(WEAPONS[id], totalBullets + (this.banked.get(id) ?? 0));
    slot.bulletsInMagazine = Math.min(bulletsInMagazine, slot.maxMagazineSize);
    this.banked.delete(id);
    return this.place(slot);
  }

  /** Leave a hole in the selected slot and hand back what was there. Null if it is our only weapon. */
  dropCurrent(): WeaponSlot | null {
    if (this.slots.filter((slot) => slot.id !== null).length <= 1) return null;
    const dropped = this.current;
    if (dropped.id === null) return null;
    dropped.isReloading = false;
    this.slots[this.selected] = emptySlot();
    return dropped;
  }

  /** First empty slot, else a new slot at the end. */
  private place(slot: WeaponSlot): number {
    let index = this.indexOf(null);
    if (index < 0) {
      index = this.slots.length;
      this.slots.push(slot);
    } else {
      this.slots[index] = slot;
    }
    return index;
  }

  // ---- Throwables --------------------------------------------------------

  grenadeCooldownRemaining(now: number): number {
    return Math.max(0, GRENADE.throwCooldown - (now - this.lastThrowAt) / 1000);
  }

  canThrow(now: number): boolean {
    return this.throwables[this.grenadeKind] > 0 && this.grenadeCooldownRemaining(now) <= 0;
  }

  /**
   * Throw the selected kind if we have one and are off cooldown. Returns the
   * kind thrown (the caller sends the intent), or null. Throwing the last one
   * moves the selection on to something we can still throw.
   */
  throwGrenade(now: number): GrenadeKind | null {
    if (!this.canThrow(now)) return null;
    const kind = this.grenadeKind;
    this.lastThrowAt = now;
    this.throwables[kind] -= 1;
    if (this.throwables[kind] <= 0) this.cycleGrenadeKind();
    return kind;
  }

  /**
   * Select the next kind we still carry, in `GRENADE_KINDS` order. With
   * nothing left of any kind the selection stays put. Returns whether it moved.
   */
  cycleGrenadeKind(): boolean {
    const start = GRENADE_KINDS.indexOf(this.grenadeKind);
    for (let step = 1; step <= GRENADE_KINDS.length; step++) {
      const kind = GRENADE_KINDS[(start + step) % GRENADE_KINDS.length];
      if (this.throwables[kind] <= 0) continue;
      if (kind === this.grenadeKind) return false;
      this.grenadeKind = kind;
      return true;
    }
    return false;
  }

  /** A throwable pickup. If the selected kind had run out, select what we just got. */
  addThrowables(kind: GrenadeKind, amount: number): void {
    this.throwables[kind] += amount;
    if (this.throwables[this.grenadeKind] <= 0) this.grenadeKind = kind;
  }

  // ---- Lifecycle ---------------------------------------------------------

  /** Death interrupts reloads; the rest is kept (weapons and ammo survive death). */
  die(): void {
    this.cancelReloads();
  }

  /**
   * Respawn: throwables top back up to the spawn loadout (loot already
   * carried is kept), reloads are cleared, weapons and ammo are kept.
   */
  respawn(): void {
    this.cancelReloads();
    for (const kind of GRENADE_KINDS) {
      this.throwables[kind] = Math.max(this.throwables[kind], GRENADE_LOADOUT[kind].start);
    }
    if (this.throwables[this.grenadeKind] <= 0) this.cycleGrenadeKind();
  }
}
