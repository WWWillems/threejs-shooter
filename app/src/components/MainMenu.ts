import "../styles/menu.css";
import {
  MAX_NICKNAME_LENGTH,
  sanitizeNickname,
} from "@threejs-shooter/shared";
import { renderControlsList } from "./controlsDisplay";

const MENU_SCREENS = ["mode-select", "controls", "nickname"] as const;

type MenuScreenName = (typeof MENU_SCREENS)[number];

/** How the next match is played: against others online, or offline against bots. */
export type GameMode = "multiplayer" | "single-player";

const MODE_TITLES: Record<GameMode, string> = {
  multiplayer: "Multiplayer",
  "single-player": "Single Player",
};

/**
 * The pre-game menu: a full-screen title screen over the darkened map. The
 * landing screen lists the game modes (Multiplayer, Single Player) plus a
 * Controls screen; picking a mode leads to the nickname/Start Game step, and
 * Start Game reports both the mode and the nickname.
 */
export class MainMenu {
  private container: HTMLElement;
  private overlay: HTMLElement;
  private isVisible = true;
  private mode: GameMode = "multiplayer";
  private onStartCallback: ((nickname: string, mode: GameMode) => void) | null = null;

  constructor(
    container: HTMLElement,
    onStartCallback?: (nickname: string, mode: GameMode) => void
  ) {
    this.container = container;
    if (onStartCallback) {
      this.onStartCallback = onStartCallback;
    }
    this.overlay = this.createOverlay();
    this.container.appendChild(this.overlay);

    this.bindModeSelectScreen();
    this.bindControlsScreen();
    this.bindNicknameScreen();
  }

  private createOverlay(): HTMLElement {
    const overlay = document.createElement("div");
    overlay.className = "main-menu";
    overlay.innerHTML = `
      <div class="menu-frame">
        <header class="menu-header">
          <img src="/logo.png" alt="Bang Bang" class="game-logo">
          <p class="menu-tagline">Isometric team shooter &middot; 5 v 5</p>
        </header>

        <div class="menu-screen" id="menu-screen-mode-select">
          <nav class="menu-list">
            <button type="button" class="menu-entry menu-entry-primary" id="menu-entry-multiplayer">
              <span class="menu-entry-body">
                <span class="menu-entry-title">Multiplayer</span>
                <span class="menu-entry-note">Play with others online</span>
              </span>
              <span class="menu-entry-cue" aria-hidden="true">&rsaquo;</span>
            </button>
            <button type="button" class="menu-entry" id="menu-entry-single-player">
              <span class="menu-entry-body">
                <span class="menu-entry-title">Single Player</span>
                <span class="menu-entry-note">Offline, 5 v 5 against bots</span>
              </span>
              <span class="menu-entry-cue" aria-hidden="true">&rsaquo;</span>
            </button>
            <button type="button" class="menu-entry" id="menu-entry-controls">
              <span class="menu-entry-body">
                <span class="menu-entry-title">Controls</span>
                <span class="menu-entry-note">Keyboard &amp; mouse bindings</span>
              </span>
              <span class="menu-entry-cue" aria-hidden="true">&rsaquo;</span>
            </button>
          </nav>
        </div>

        <div class="menu-screen" id="menu-screen-controls" hidden>
          <button type="button" class="menu-back-button" id="menu-controls-back-button">&larr; Back</button>
          <section class="menu-section">
            <h2 class="menu-section-title">Controls</h2>
            ${renderControlsList()}
          </section>
        </div>

        <div class="menu-screen" id="menu-screen-nickname" hidden>
          <button type="button" class="menu-back-button" id="menu-back-button">&larr; Back</button>
          <section class="menu-section">
            <h2 class="menu-section-title" id="menu-nickname-title">Multiplayer</h2>
            <label class="menu-field" for="nickname-input">
              <span class="menu-field-label">Your name</span>
              <input type="text" id="nickname-input" class="nickname-input" placeholder="Enter a nickname" maxlength="${MAX_NICKNAME_LENGTH}" autocomplete="nickname">
            </label>
          </section>
          <p class="menu-error" id="menu-error" role="alert" hidden></p>
          <button type="button" id="start-button" class="start-button" disabled>Start Game</button>
        </div>
      </div>
    `;

    return overlay;
  }

  private bindModeSelectScreen(): void {
    document
      .getElementById("menu-entry-multiplayer")
      ?.addEventListener("click", () => this.pickMode("multiplayer"));
    document
      .getElementById("menu-entry-single-player")
      ?.addEventListener("click", () => this.pickMode("single-player"));
    document
      .getElementById("menu-entry-controls")
      ?.addEventListener("click", this.showScreen.bind(this, "controls"));
  }

  /** Remember the mode and move on to the shared nickname step. */
  private pickMode(mode: GameMode): void {
    this.mode = mode;
    const title = document.getElementById("menu-nickname-title");
    if (title) title.textContent = MODE_TITLES[mode];
    this.showScreen("nickname");
  }

  private bindControlsScreen(): void {
    document
      .getElementById("menu-controls-back-button")
      ?.addEventListener("click", this.showScreen.bind(this, "mode-select"));
  }

  private bindNicknameScreen(): void {
    document
      .getElementById("menu-back-button")
      ?.addEventListener("click", this.showScreen.bind(this, "mode-select"));

    document
      .getElementById("start-button")
      ?.addEventListener("click", this.onStartButtonClick.bind(this));

    const nicknameInput = document.getElementById("nickname-input");
    if (nicknameInput) {
      nicknameInput.addEventListener("input", this.validateNickname.bind(this));
      nicknameInput.addEventListener("keydown", this.onNicknameKeyDown.bind(this));
    }
  }

  /** Enter in the nickname field starts the game, as in any title screen. */
  private onNicknameKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Enter") return;
    const startButton = document.getElementById(
      "start-button"
    ) as HTMLButtonElement | null;
    if (!startButton || startButton.disabled) return;
    event.preventDefault();
    this.onStartButtonClick();
  }

  private showScreen(name: MenuScreenName): void {
    for (const screen of MENU_SCREENS) {
      this.getScreen(screen).hidden = screen !== name;
    }
    // Only the controls reference is wide enough to need the roomier frame.
    this.overlay
      .querySelector(".menu-frame")
      ?.classList.toggle("menu-frame-wide", name === "controls");
    if (name === "nickname") {
      document.getElementById("nickname-input")?.focus();
    }
  }

  private getScreen(name: MenuScreenName): HTMLElement {
    const screen = document.getElementById(`menu-screen-${name}`);
    if (!screen) {
      throw new Error(`Missing menu screen: ${name}`);
    }
    return screen;
  }

  private onStartButtonClick(): void {
    this.clearError();
    // Hide the overlay
    this.hide();

    // Get nickname value
    const nicknameInput = document.getElementById(
      "nickname-input"
    ) as HTMLInputElement;
    const nickname = sanitizeNickname(nicknameInput?.value);

    // Call the start callback if provided
    if (this.onStartCallback) {
      this.onStartCallback(nickname, this.mode);
    }
  }

  private validateNickname(): void {
    const nicknameInput = document.getElementById(
      "nickname-input"
    ) as HTMLInputElement;
    const startButton = document.getElementById(
      "start-button"
    ) as HTMLButtonElement;

    if (nicknameInput && startButton) {
      startButton.disabled = !nicknameInput.value.trim();
    }
  }

  /** Show why the last Start Game attempt did not get us into the game. */
  public showError(message: string): void {
    const error = document.getElementById("menu-error");
    if (!error) return;
    error.textContent = message;
    error.hidden = false;
    this.showScreen("nickname");
  }

  private clearError(): void {
    const error = document.getElementById("menu-error");
    if (!error) return;
    error.textContent = "";
    error.hidden = true;
  }

  public hide(): void {
    if (this.isVisible) {
      this.overlay.style.display = "none";
      this.isVisible = false;
    }
  }

  public show(): void {
    if (!this.isVisible) {
      this.overlay.style.display = "flex";
      this.isVisible = true;
    }
  }
}
