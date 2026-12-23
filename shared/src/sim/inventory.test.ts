import { describe, expect, it } from "vitest";
import { GRENADE, GRENADE_LOADOUT } from "./grenade";
import { Inventory, MAX_WEAPON_SLOTS, STARTING_WEAPON_IDS } from "./inventory";
import { LOOT_WEAPON_IDS, WEAPONS } from "./weapons";

describe("Inventory: weapons", () => {
  it("starts with the pistol, rifle and shotgun, full magazines and spawn reserves", () => {
    const inv = new Inventory();
    expect(inv.slots.map((s) => s.id)).toEqual(STARTING_WEAPON_IDS);
    for (const slot of inv.slots) {
      const stats = WEAPONS[slot.id!];
      expect(slot.bulletsInMagazine).toBe(stats.magazineSize);
      expect(slot.totalBullets).toBe(stats.reserveAmmo);
    }
    expect(inv.selected).toBe(0);
  });

  it("spends one round per shot and enforces the fire rate", () => {
    const inv = new Inventory();
    expect(inv.shoot(1000)).toBe(true);
    expect(inv.current.bulletsInMagazine).toBe(WEAPONS.pistol.magazineSize - 1);
    // Too soon.
    expect(inv.shoot(1000 + WEAPONS.pistol.fireRate * 1000 - 1)).toBe(false);
    expect(inv.shoot(1000 + WEAPONS.pistol.fireRate * 1000)).toBe(true);
  });

  it("does not fire an empty magazine, while reloading, or from an empty slot", () => {
    const inv = new Inventory();
    inv.current.bulletsInMagazine = 0;
    expect(inv.canShoot(5000)).toBe(false);
    inv.current.bulletsInMagazine = 3;
    inv.startReload(5000);
    expect(inv.canShoot(5000)).toBe(false);
    inv.select(1);
    inv.dropCurrent();
    expect(inv.current.id).toBeNull();
    expect(inv.canShoot(9000)).toBe(false);
  });

  it("reloads only from the weapon's own reserve, on its own timer", () => {
    const inv = new Inventory();
    inv.grantWeapon("rocket", 2);
    expect(inv.current.id).toBe("rocket");
    expect(inv.shoot(0)).toBe(true);
    expect(inv.current.bulletsInMagazine).toBe(0);
    expect(inv.startReload(100)).toBe(true);
    expect(inv.reloadDue(100 + WEAPONS.rocket.reloadTime * 1000 - 1)).toBe(false);
    expect(inv.reloadFraction(100 + WEAPONS.rocket.reloadTime * 500)).toBeCloseTo(0.5);
    expect(inv.updateReload(100 + WEAPONS.rocket.reloadTime * 1000)).toBe(true);
    expect(inv.current.bulletsInMagazine).toBe(1);
    expect(inv.current.totalBullets).toBe(1);
    expect(inv.current.isReloading).toBe(false);
  });

  it("refuses a reload with a full magazine or no reserve", () => {
    const inv = new Inventory();
    expect(inv.canReload()).toBe(false);
    inv.current.bulletsInMagazine = 1;
    inv.current.totalBullets = 0;
    expect(inv.canReload()).toBe(false);
  });

  it("banks ammo for weapons not yet carried and pays it out on acquisition", () => {
    const inv = new Inventory();
    inv.addAmmo("flamethrower", 40);
    inv.addAmmo("rocket", 2);
    inv.grantWeapon("flamethrower", 20);
    expect(inv.current.id).toBe("flamethrower");
    expect(inv.current.totalBullets).toBe(60);
    inv.grantWeapon("rocket", 2);
    expect(inv.current.totalBullets).toBe(4);
    // Fuel never leaked into another gun.
    expect(inv.slots[0].totalBullets).toBe(WEAPONS.pistol.reserveAmmo);
    expect(inv.banked.size).toBe(0);
  });

  it("adds the four loot guns to seven slots and turns duplicate loot into ammo", () => {
    const inv = new Inventory();
    for (const id of LOOT_WEAPON_IDS) inv.grantWeapon(id);
    expect(inv.slots).toHaveLength(MAX_WEAPON_SLOTS);
    const reserve = inv.current.totalBullets;
    const result = inv.grantWeapon("arc");
    expect(result.duplicate).toBe(true);
    expect(inv.slots).toHaveLength(MAX_WEAPON_SLOTS);
    expect(inv.slots[result.index].totalBullets).toBe(
      reserve + WEAPONS.arc.ammoPickup + WEAPONS.arc.magazineSize
    );
  });

  it("drops the selected weapon into a hole and cycles over the hole", () => {
    const inv = new Inventory();
    inv.select(1);
    const dropped = inv.dropCurrent();
    expect(dropped?.id).toBe("rifle");
    expect(inv.slots[1].id).toBeNull();
    expect(inv.nextOccupied(1)).toBe(2);
    inv.select(2);
    expect(inv.nextOccupied(1)).toBe(0);
    expect(inv.nextOccupied(-1)).toBe(0);
    // A ground pickup refills the hole with the rounds it was dropped with.
    const index = inv.addWeapon("rifle", 7, 40);
    expect(index).toBe(1);
    expect(inv.slots[1]).toMatchObject({ id: "rifle", bulletsInMagazine: 7, totalBullets: 40 });
  });

  it("will not drop the last weapon", () => {
    const inv = new Inventory();
    inv.dropCurrent();
    inv.select(1);
    inv.dropCurrent();
    inv.select(2);
    expect(inv.dropCurrent()).toBeNull();
  });

  it("selects only valid, different slots", () => {
    const inv = new Inventory();
    expect(inv.select(0)).toBe(false);
    expect(inv.select(3)).toBe(false);
    expect(inv.select(2)).toBe(true);
    expect(inv.current.id).toBe("shotgun");
  });
});

describe("Inventory: throwables", () => {
  it("spawns with the loadout, frag selected", () => {
    const inv = new Inventory();
    expect(inv.grenadeKind).toBe("frag");
    expect(inv.throwables.frag).toBe(GRENADE_LOADOUT.frag.start);
    expect(inv.throwables.gas).toBe(0);
  });

  it("throws one at a time on the shared cooldown", () => {
    const inv = new Inventory();
    expect(inv.throwGrenade(0)).toBe("frag");
    expect(inv.throwables.frag).toBe(GRENADE_LOADOUT.frag.start - 1);
    expect(inv.throwGrenade(GRENADE.throwCooldown * 1000 - 1)).toBeNull();
    expect(inv.grenadeCooldownRemaining(GRENADE.throwCooldown * 500)).toBeCloseTo(GRENADE.throwCooldown / 2);
    expect(inv.throwGrenade(GRENADE.throwCooldown * 1000)).toBe("frag");
  });

  it("moves the selection on when the last of a kind is thrown", () => {
    const inv = new Inventory();
    inv.throwables.frag = 1;
    expect(inv.throwGrenade(0)).toBe("frag");
    expect(inv.grenadeKind).toBe("smoke");
  });

  it("cycles only through kinds with something left", () => {
    const inv = new Inventory();
    expect(inv.cycleGrenadeKind()).toBe(true);
    expect(inv.grenadeKind).toBe("smoke");
    inv.cycleGrenadeKind();
    expect(inv.grenadeKind).toBe("flash");
    inv.cycleGrenadeKind();
    expect(inv.grenadeKind).toBe("frag");
    inv.throwables.frag = 0;
    inv.throwables.smoke = 0;
    inv.throwables.flash = 0;
    inv.grenadeKind = "flash";
    expect(inv.cycleGrenadeKind()).toBe(false);
  });

  it("selects picked-up loot when the selected kind had run out", () => {
    const inv = new Inventory();
    inv.throwables.frag = 0;
    inv.addThrowables("gas", 2);
    expect(inv.grenadeKind).toBe("gas");
    inv.throwables.frag = 2;
    inv.grenadeKind = "frag";
    inv.addThrowables("molotov", 1);
    expect(inv.grenadeKind).toBe("frag");
  });
});

describe("Inventory: lifecycle", () => {
  it("death cancels reloads but keeps weapons and ammo", () => {
    const inv = new Inventory();
    inv.grantWeapon("arc");
    inv.current.bulletsInMagazine = 1;
    inv.startReload(0);
    inv.die();
    expect(inv.current.isReloading).toBe(false);
    expect(inv.has("arc")).toBe(true);
  });

  it("respawn tops throwables back up to the loadout and keeps loot", () => {
    const inv = new Inventory();
    inv.throwables.frag = 0;
    inv.throwables.smoke = 0;
    inv.addThrowables("gas", 3);
    inv.respawn();
    expect(inv.throwables.frag).toBe(GRENADE_LOADOUT.frag.start);
    expect(inv.throwables.smoke).toBe(GRENADE_LOADOUT.smoke.start);
    expect(inv.throwables.gas).toBe(3);
  });
});

describe("Inventory timing", () => {
  it("averages the nominal fire rate when polled on a coarse frame clock", () => {
    const inv = new Inventory();
    inv.select(1);
    inv.current.bulletsInMagazine = 1000;
    let shots = 0;
    for (let frame = 0; frame < 600; frame++) if (inv.shoot(5000 + (frame * 1000) / 60)) shots += 1;
    expect(Math.abs(shots / 10 - 1 / WEAPONS.rifle.fireRate)).toBeLessThan(0.2);
  });

  it("abandons a reload when the weapon is put away", () => {
    const inv = new Inventory();
    inv.shoot(0);
    inv.startReload(0);
    inv.select(1);
    inv.select(0);
    expect(inv.updateReload(60_000)).toBe(false);
    expect(inv.current.bulletsInMagazine).toBe(WEAPONS.pistol.magazineSize - 1);
  });
});
