import "../styles/menu.css";
import {
  MAX_NICKNAME_LENGTH,
  sanitizeNickname,
  type MatchMode,
  type RoomSummary,
} from "@threejs-shooter/shared";
import { BOT_DIFFICULTIES, type BotDifficulty } from "@threejs-shooter/shared/bots";
import { renderControlsList } from "./controlsDisplay";
import { objectiveHint } from "./scoreFormat";

const MENU_SCREENS = ["mode-select", "rooms", "controls", "nickname"] as const;

type MenuScreenName = (typeof MENU_SCREENS)[number];

/** How the next match is played: against others online, or offline against bots. */
export type GameMode = "multiplayer" | "single-player";

const MODE_TITLES: Record<GameMode, string> = {
  multiplayer: "Multiplayer",
  "single-player": "Single Player",
};

/** What Start Game reports: who, how, which room and how it is won. */
export interface StartRequest {
  nickname: string;
  mode: GameMode;
  /** The server room to join; `null` for single player, whose room is built in the tab. */
  roomId: string | null;
  /** The match mode of the chosen room. Offline it is what the tab's room is built with. */
  matchMode: MatchMode;
  /** How good the bots are; means nothing online, where there are none. */
  difficulty: BotDifficulty;
}

const DIFFICULTY_NAMES: Record<BotDifficulty, string> = { easy: "Easy", normal: "Normal", hard: "Hard" };

export interface MainMenuOptions {
  /**
   * The rooms to list for `mode`: the game server's for Multiplayer, one
   * offline room per match mode for Single Player.
   */
  fetchRooms: (mode: GameMode) => Promise<RoomSummary[]>;
  onStart: (request: StartRequest) => void;
}

/**
 * The pre-game menu: a full-screen title screen over the darkened map. The
 * landing screen lists the game modes (Multiplayer, Single Player) plus a
 * Controls screen. Both game modes lead to a room list (the server's rooms,
 * or the offline rooms, one per match mode), then to the nickname/Start Game
 * step. Start Game reports the mode, the nickname and the chosen room.
 */
export class MainMenu {
  private container: HTMLElement;
  private overlay: HTMLElement;
  private isVisible = true;
  private mode: GameMode = "multiplayer";
  private roomId: string | null = null;
  private roomName: string | null = null;
  private matchMode: MatchMode = "deathmatch";
  private readonly options: MainMenuOptions;

  constructor(container: HTMLElement, options: MainMenuOptions) {
    this.container = container;
    this.options = options;
    this.overlay = this.createOverlay();
    this.container.appendChild(this.overlay);

    this.bindModeSelectScreen();
    this.bindRoomsScreen();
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

        <div class="menu-screen" id="menu-screen-rooms" hidden>
          <button type="button" class="menu-back-button" id="menu-rooms-back-button">&larr; Back</button>
          <section class="menu-section">
            <h2 class="menu-section-title">Pick a room</h2>
            <nav class="menu-list" id="menu-room-list"></nav>
            <p class="menu-note" id="menu-rooms-status" hidden></p>
          </section>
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
            <fieldset class="menu-field menu-choice" id="menu-difficulty" hidden>
              <legend class="menu-field-label">Bots</legend>
              <div class="menu-choice-options">
                ${BOT_DIFFICULTIES.map((level) => `
                <label class="menu-choice-option">
                  <input type="radio" name="bot-difficulty" value="${level}"${level === "normal" ? " checked" : ""}>
                  <span>${DIFFICULTY_NAMES[level]}</span>
                </label>`).join("")}
              </div>
            </fieldset>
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

  /** Remember the mode and list its rooms: the server's online, one per match mode offline. */
  private pickMode(mode: GameMode): void {
    this.mode = mode;
    this.roomId = null;
    this.roomName = null;
    this.showScreen("rooms");
    void this.loadRooms();
  }

  private bindRoomsScreen(): void {
    document
      .getElementById("menu-rooms-back-button")
      ?.addEventListener("click", this.showScreen.bind(this, "mode-select"));
  }

  /** Fetch the server's rooms and list them; a failed fetch says so. */
  private async loadRooms(): Promise<void> {
    const list = document.getElementById("menu-room-list");
    const status = document.getElementById("menu-rooms-status");
    if (!list || !status) return;
    list.replaceChildren();
    status.textContent = "Looking for rooms…";
    status.hidden = false;

    const mode = this.mode;
    const rooms = await this.options.fetchRooms(mode);
    // The player may have gone back (or picked the other mode) meanwhile; don't repaint.
    if (this.getScreen("rooms").hidden || this.mode !== mode) return;
    if (rooms.length === 0) {
      status.textContent = mode === "multiplayer" ? "No rooms found. Is the server up?" : "No offline rooms.";
      return;
    }
    status.hidden = true;
    for (const room of rooms) list.appendChild(this.roomEntry(room, mode));
  }

  private roomEntry(room: RoomSummary, mode: GameMode): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "menu-entry";
    button.dataset.roomId = room.id;
    button.innerHTML = `
      <span class="menu-entry-body">
        <span class="menu-entry-title"></span>
        <span class="menu-entry-note"></span>
      </span>
      <span class="menu-entry-cue" aria-hidden="true">&rsaquo;</span>
    `;
    button.querySelector(".menu-entry-title")!.textContent = room.name;
    button.querySelector(".menu-entry-note")!.textContent = roomNote(room, mode);
    button.addEventListener("click", () => this.pickRoom(room));
    return button;
  }

  private pickRoom(room: RoomSummary): void {
    this.roomId = room.id;
    this.roomName = room.name;
    this.matchMode = room.mode;
    this.showNickname();
  }

  private showNickname(): void {
    const title = document.getElementById("menu-nickname-title");
    if (title) title.textContent = this.roomName ?? MODE_TITLES[this.mode];
    const difficulty = document.getElementById("menu-difficulty");
    if (difficulty) difficulty.hidden = this.mode !== "single-player";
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
      ?.addEventListener("click", () => this.showScreen("rooms"));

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

    this.options.onStart({
      nickname,
      mode: this.mode,
      roomId: this.mode === "multiplayer" ? this.roomId : null,
      matchMode: this.matchMode,
      difficulty: this.pickedDifficulty(),
    });
  }

  private pickedDifficulty(): BotDifficulty {
    const picked = this.overlay.querySelector<HTMLInputElement>('input[name="bot-difficulty"]:checked')?.value;
    return BOT_DIFFICULTIES.find((level) => level === picked) ?? "normal";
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

/** The second line of a room entry: occupancy online, "against bots" offline, and how it is won. */
function roomNote(room: RoomSummary, mode: GameMode): string {
  const objective = objectiveHint(room.mode);
  switch (mode) {
    case "multiplayer": {
      const players = room.players.blue + room.players.red;
      const seats = room.teamSize * 2;
      const full = players >= seats;
      const phase = room.phase === "active" ? "Round in progress" : "Waiting for players";
      return `${players} / ${seats} players · ${full ? "Full" : phase} · ${objective}`;
    }
    case "single-player":
      return `Offline, ${room.teamSize} v ${room.teamSize} against bots · ${objective}`;
    default: {
      const unhandled: never = mode;
      throw new Error(`Unknown game mode: ${String(unhandled)}`);
    }
  }
}
