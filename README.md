# Bang bang - A vibe coded Three.js multiplayer shooter

An isometric multiplayer shooter built with Three.js on the client and socket.io on the server.
This repository is an npm-workspaces monorepo containing the client, the server and the shared
event contract between them.

## Layout

```
threejs-shooter/
├── app/       @threejs-shooter/app     Vite + Three.js browser client
├── server/    @threejs-shooter/server  Express + socket.io game server (dist/ is committed)
├── shared/    @threejs-shooter/shared  GAME_EVENTS constants and event payload types
├── .cursor/   Cursor rules (AI context)
└── .agents/   Agent skills
```

- `app` depends on `shared` for the socket event names and payload types.
- `server` bundles `shared` into `server/dist/index.mjs` via pkgroll, so the deployed bundle is self-contained.
- `shared` is source-only TypeScript; there is no build step for it.

## Prerequisites

- Node.js 22 (see `.nvmrc`)
- npm 10+

## Getting started

```bash
npm install          # installs all workspaces from the root
npm run dev:server   # socket.io server on http://localhost:3000
npm run dev:app      # Vite dev server on http://localhost:5173
```

The client reads the server URL from `VITE_SERVER_URL` and falls back to `http://localhost:3000`.

## Building levels

The development-only editor is available at `/editor.html`:

```bash
npm run dev:editor
```

It edits the checked-in JSON documents under `shared/levels/`. The editor can export a level
for review; install that export with the validator/normalizer:

```bash
npm run import:level -- ./path/to/export.json [level-id]
```

Gameplay loads the same active level on both ends. Use `VITE_LEVEL_ID` for the client and
`LEVEL_ID` for the server; both default to `default`. The server must be restarted after
changing its level environment variable.

## Generating game textures

The `generate-game-textures` skill creates tileable PBR surface materials and transparent
decals using GPT-Image-2.6 (`gpt-image-2.6-flare` for drafts,
`gpt-image-2.6-sunburst` for finals). It also derives normal, roughness, height, and ambient-occlusion
maps from the generated basecolor image.

Set the OpenAI key in the root `.env` file:

```env
OPENAI_API_KEY=your_key_here
```

Install the skill's image-processing dependency once:

```bash
cd .agents/skills/generate-game-textures/scripts
npm install
cd ../../../..
```

Generate inexpensive drafts first:

```bash
node .agents/skills/generate-game-textures/scripts/generate.mjs \
  --slug wet-asphalt \
  --prompt "wet cracked asphalt, thin rain film, faint oil sheen, scattered grit" \
  --variants 2
```

Drafts and tile previews are written to `.agents/skills/generate-game-textures/out/`.
After reviewing a draft, generate the final texture set:

```bash
node .agents/skills/generate-game-textures/scripts/generate.mjs \
  --slug wet-asphalt \
  --prompt "wet cracked asphalt, thin rain film, faint oil sheen, scattered grit" \
  --final \
  --roughness-mode direct \
  --strength 6
```

Final materials are written to `app/public/textures/<slug>/`. Transparent decals use:

```bash
node .agents/skills/generate-game-textures/scripts/generate.mjs \
  --kind decal \
  --slug bullet-hole-concrete \
  --prompt "single bullet impact hole in concrete, chipped rim, dark centre" \
  --final
```

Use `--ref /path/to/reference.png` to generate from a subject reference. Material style
references from `mockup-001.png` are included automatically; use `--no-style` to omit them.
Use `--dry-run` to inspect the prompt and output paths without calling the API.

For Blender material setup through Blender MCP, see
[`.agents/skills/generate-game-textures/BLENDER.md`](.agents/skills/generate-game-textures/BLENDER.md).
The Blender setup reads the same files from `app/public/` and does not pack them into the
`.blend` file.

## Building

```bash
npm run build        # builds app and server
npm run build:app    # tsc + vite build -> app/dist (gitignored)
npm run build:server # pkgroll -> server/dist/index.mjs (committed)
```

## Deploying the server

See [server/README.md](server/README.md).

## Production deployment

The production deployment has two parts:

- Frontend: Vercel at `https://bang-bang.dapps.be`
- API: the cloud server at `https://bang-bang-api.dapps.be`, with Nginx proxying to
  `localhost:3000` and PM2 running the Node server

### Frontend (Vercel)

The Vercel project must be connected to this repository, `WWWillems/threejs-shooter`, rather
than the archived standalone frontend repository. Use the repository root as Vercel's root
directory so npm workspaces resolve correctly:

- Framework preset: `Vite`
- Root directory: `./`
- Install command: `npm ci`
- Build command: `npm run build:app`
- Output directory: `app/dist`
- Production branch: `master`

Set this production environment variable in Vercel:

```env
VITE_SERVER_URL=https://bang-bang-api.dapps.be
```

`app/dist` is gitignored, so building the app on the API server does not update the Vercel
frontend. Push the frontend changes to `master` and redeploy the Vercel project.

### API server

The API server runs from the monorepo checkout. The old
`WWWillems/threejs-shooter-server` repository is archived; a deployment that was cloned from
it should be replaced with a checkout of this repository rather than pulled with
`--allow-unrelated-histories`.

Install runtime dependencies and start the API with PM2:

```bash
cd /var/www/bang-bang-game
npm ci --omit=dev -w server
pm2 start npm \
  --name threejs-shooter-server \
  --cwd /var/www/bang-bang-game/server \
  -- start
pm2 save
```

Starting the server through `npm start` is intentional. Some older PM2 versions try to
`require()` the ESM bundle directly and fail with `ERR_REQUIRE_ESM`; the npm start script
launches it correctly with Node:

```text
node ./dist/index.mjs
```

For routine deployments:

```bash
cd /var/www/bang-bang-game
git pull
npm ci --omit=dev -w server
pm2 restart threejs-shooter-server
```

Nginx should proxy `https://bang-bang-api.dapps.be` to `http://localhost:3000` and preserve
the WebSocket upgrade headers. The frontend must use the public API hostname above; it must
not use `http://localhost:3000`, because that would refer to the player's own computer.

## Controls

- WASD - Move
- Mouse - Aim
- Left Click - Shoot
- R - Reload
- 1 / 2 / 3 - Select weapon, Q / E - Previous / next weapon
- Tab - Leaderboard

## History

`app/` and `server/` used to be separate repositories. Their pre-merge history is preserved
as the tags `archive/standalone-app` (this repo) and `archive/standalone-server`
(`WWWillems/threejs-shooter-server`, archived).

## License

MIT
