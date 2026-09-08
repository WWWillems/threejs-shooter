import "../styles/pause.css";
import { renderControlsList } from "./controlsDisplay";

const PAUSE_SCREENS = ["main", "controls", "confirm-leave"] as const;

type PauseScreenName = (typeof PAUSE_SCREENS)[number];

/** What the pause menu needs from the game around it. */
export interface PauseMenuHost {
  /** Whether Escape should open the menu at all: only once we are in a match. */
  canPause: () => boolean;
  /** The menu opened or closed; the caller decides what that does to the controls. */
  onPausedChange: (paused: boolean) => void;
  /** The player confirmed Back to lobby: leave the match and put the title screen up. */
  onLeaveMatch: () => void;
  /**
   * Whether opening the menu really halts the match. Online it never does
   * (the server keeps ticking); offline the room is ours and it does.
   */
  haltsMatch?: () => boolean;
}

/**
 * The in-match Escape menu: the same full-screen darkened shell as the title
 * screen, over the running game. Resume, the controls reference, and Back to
 * lobby behind a confirmation step, since leaving costs the player their
 * round.
 *
 * Online, pausing is presentation only: the server keeps ticking and the
 * world keeps rendering behind the overlay; all this does is take the
 * player's hands off the controls. Offline the host really pauses the room,
 * and the tagline says so.
 */
export class PauseMenu {
  private readonly overlay: HTMLElement;
  private open = false;
  private screen: PauseScreenName = "main";

  constructor(
    container: HTMLElement,
    private readonly host: PauseMenuHost
  ) {
    this.overlay = this.createOverlay();
    container.appendChild(this.overlay);
    this.bind();
    document.addEventListener("keydown", this.handleKeyDown);
  }

  public get isOpen(): boolean {
    return this.open;
  }

  private createOverlay(): HTMLElement {
    const overlay = document.createElement("div");
    // The title screen's shell class carries the backdrop, the vignette and
    // the centring; `pause-menu` only lifts it above the in-match UI.
    overlay.className = "main-menu pause-menu";
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="menu-frame">
        <header class="menu-header pause-header">
          <h1 class="pause-title">Paused</h1>
          <p class="menu-tagline" id="pause-tagline">The match is still running</p>
        </header>

        <div class="menu-screen" id="pause-screen-main">
          <nav class="menu-list">
            <button type="button" class="menu-entry menu-entry-primary" id="pause-entry-resume">
              <span class="menu-entry-body">
                <span class="menu-entry-title">Resume</span>
                <span class="menu-entry-note">Back to the match</span>
              </span>
              <span class="menu-entry-cue" aria-hidden="true">&rsaquo;</span>
            </button>
            <button type="button" class="menu-entry" id="pause-entry-controls">
              <span class="menu-entry-body">
                <span class="menu-entry-title">Controls</span>
                <span class="menu-entry-note">Keyboard &amp; mouse bindings</span>
              </span>
              <span class="menu-entry-cue" aria-hidden="true">&rsaquo;</span>
            </button>
            <button type="button" class="menu-entry menu-entry-danger" id="pause-entry-leave">
              <span class="menu-entry-body">
                <span class="menu-entry-title">Back to lobby</span>
                <span class="menu-entry-note">Leave the match and return to the menu</span>
              </span>
              <span class="menu-entry-cue" aria-hidden="true">&rsaquo;</span>
            </button>
          </nav>
        </div>

        <div class="menu-screen" id="pause-screen-controls" hidden>
          <button type="button" class="menu-back-button" id="pause-controls-back">&larr; Back</button>
          <section class="menu-section">
            <h2 class="menu-section-title">Controls</h2>
            ${renderControlsList()}
          </section>
        </div>

        <div class="menu-screen" id="pause-screen-confirm-leave" hidden>
          <button type="button" class="menu-back-button" id="pause-confirm-back">&larr; Back</button>
          <section class="menu-section">
            <h2 class="menu-section-title">Back to lobby</h2>
            <p class="pause-confirm-text">
              You will leave the match and disconnect from the round. Your kills
              are lost and re-joining puts you on a freshly balanced team.
            </p>
            <div class="pause-confirm-actions">
              <button type="button" class="start-button start-button-quiet" id="pause-confirm-cancel">Stay in match</button>
              <button type="button" class="start-button start-button-danger" id="pause-confirm-leave">Back to lobby</button>
            </div>
          </section>
        </div>
      </div>
    `;
    return overlay;
  }

  private bind(): void {
    const click = (id: string, handler: () => void) =>
      this.overlay.querySelector(`#${id}`)?.addEventListener("click", handler);

    click("pause-entry-resume", () => this.close());
    click("pause-entry-controls", () => this.showScreen("controls"));
    click("pause-entry-leave", () => this.showScreen("confirm-leave"));
    click("pause-controls-back", () => this.showScreen("main"));
    click("pause-confirm-back", () => this.showScreen("main"));
    click("pause-confirm-cancel", () => this.showScreen("main"));
    click("pause-confirm-leave", () => this.leaveMatch());
  }

  /**
   * Escape opens the menu, steps back out of a sub-screen, and closes it
   * again from the top level. Anything that already claimed the key keeps it:
   * an open chat stops the event at its own input, and whoever handled it
   * first marks it, so the two never fight over Escape.
   */
  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== "Escape" || event.defaultPrevented) return;

    if (!this.open) {
      if (!this.host.canPause()) return;
      event.preventDefault();
      this.show();
      return;
    }

    event.preventDefault();
    if (this.screen === "main") this.close();
    else this.showScreen("main");
  };

  private show(): void {
    if (this.open) return;
    this.open = true;
    this.showScreen("main");
    const tagline = this.overlay.querySelector("#pause-tagline");
    if (tagline) {
      tagline.textContent = this.host.haltsMatch?.()
        ? "The match is paused"
        : "The match is still running";
    }
    this.overlay.hidden = false;
    this.host.onPausedChange(true);
  }

  /** Resume, or drop the overlay because the player is no longer in a match. */
  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.overlay.hidden = true;
    this.host.onPausedChange(false);
  }

  private leaveMatch(): void {
    // Close first so the controls are released before the host tears the
    // match down; it decides what comes up in our place.
    this.close();
    this.host.onLeaveMatch();
  }

  private showScreen(name: PauseScreenName): void {
    this.screen = name;
    for (const screen of PAUSE_SCREENS) {
      this.getScreen(screen).hidden = screen !== name;
    }
    // Only the controls reference is wide enough to need the roomier frame,
    // as on the title screen.
    this.overlay
      .querySelector(".menu-frame")
      ?.classList.toggle("menu-frame-wide", name === "controls");
  }

  private getScreen(name: PauseScreenName): HTMLElement {
    const screen = this.overlay.querySelector<HTMLElement>(
      `#pause-screen-${name}`
    );
    if (!screen) {
      throw new Error(`Missing pause screen: ${name}`);
    }
    return screen;
  }
}
