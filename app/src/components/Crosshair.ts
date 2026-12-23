/** Gap at zero spread, px. */
const MIN_GAP = 5;
const MAX_GAP = 44;
/** Pixels of gap per radian of spread: roughly the cone's half-width at mid range on a 900 px tall view. */
const GAP_PER_RADIAN = 420;

/** The mouse cursor in play: opens up with weapon spread and flashes a marker on a confirmed hit. */
export class Crosshair {
  private readonly element = document.createElement("div");
  private readonly marker = document.createElement("div");
  private markerAnimation: Animation | null = null;
  private gap = MIN_GAP;

  constructor(container: HTMLElement) {
    this.element.id = "crosshair";
    this.element.className = "crosshair";
    this.element.setAttribute("aria-hidden", "true");
    this.element.innerHTML = '<i class="crosshair-tick"></i>'.repeat(4);
    this.marker.className = "hit-marker";
    this.marker.innerHTML = "<i></i>".repeat(4);
    this.element.append(this.marker);
    container.append(this.element);
  }

  moveTo(x: number, y: number): void {
    this.element.style.transform = `translate(${x}px, ${y}px)`;
  }

  setSpread(radians: number): void {
    const gap = Math.round(Math.min(MAX_GAP, MIN_GAP + radians * GAP_PER_RADIAN));
    if (gap === this.gap) return;
    this.gap = gap;
    this.element.style.setProperty("--gap", `${gap}px`);
  }

  hit(): void {
    // A kill arrives together with its last hit; let the bigger marker win.
    if (this.marker.classList.contains("is-kill") && this.markerAnimation?.playState === "running") return;
    this.flash(false, 180);
  }

  kill(): void {
    this.flash(true, 420);
  }

  private flash(kill: boolean, duration: number): void {
    this.marker.classList.toggle("is-kill", kill);
    this.markerAnimation?.cancel();
    this.markerAnimation = this.marker.animate(
      [
        { opacity: 1, transform: "scale(1.45)" },
        { opacity: 1, transform: "scale(1)", offset: 0.35 },
        { opacity: 0, transform: "scale(1)" },
      ],
      { duration, easing: "ease-out" }
    );
  }
}
