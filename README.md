# us!!

A 2.5D isometric co-op world for Shaurya and Arushi, on Android and Windows. The app opens on a main screen (Play, Settings, Quit). The 3D world opens **only once both players have pressed Play**; until then you see the waiting room and the care drawers.

The world is a pastel archipelago of seven biomes joined by land bridges:
- the Sunlit Prairie Homestead in the centre;
- the Sakura Wind-Blossom Grove to the east;
- the Azure Whisper Woods to the west;
- the Cloud-Reach Starlight Cliffs to the north;
- the Crystal Dew Lagoon to the south;
- the Amber Maple Hollow to the south-east;
- the Frostpine Hollow to the north-west.

Around the world you'll find:
- ruins sealed by twin runes, Two-Key chests, giant co-op nodes, twin braziers and a light-beam bridge;
- a homestead camp with a Crafting Table, Furnace, Anvil, Loom, Hearth and Keepsake Chest;
- a Minecraft-style hotbar, with a rose button to open the shared pouch and hold-a-slot for the tool wheel;
- an emote button for the couple actions;
- daily co-op quests that pay Love Stars;
- eight things to do together (sunset, picnic, stargazing, fishing, lanterns, campfire, leaf fight, snowman), all pinned on the map;
- swimming, bouquets from the wildflower meadow, and a bed that skips to morning.

| Key (PC) | Does |
|---|---|
| WASD / arrows | Move |
| Space | Jump |
| E | The big action button |
| 1-7 | Hold a bar slot |
| I, M, Q, Esc | Pouch, map, emotes, close |
| F11 | Full screen (Windows app) |

## Run and test

```bash
npm install
npx vite --mode demo --port 5199     # demo mode: no Firebase, data stays in this browser
# open  http://localhost:5199/?awake   and   http://localhost:5199/?as=shaurya&awake   in two windows
node tools/test-all.mjs out/          # full two-phone sweep (53 checks): gathering, crafting, panels, 12 rooms, every
                                      # interior object, couple actions, drawers, mood/poke sync, disconnect
node tools/test-expansion.mjs out/    # solo sweep (41 checks + screenshots): every biome & ruin, draw calls < 80, hotbar,
                                      # inventory, tool wheel, emotes, stations, runes, chests, giants, bridges, gifts
node tools/test-v10.mjs out/ ui       # main screen, tutorials, map, sleep  (also: world, or: acts medium a / acts medium b)
node tools/test-coop.mjs out/         # shorter two-phone run: gate → countdown → world → build → interior → disconnect
node tools/test-ui.mjs out/           # drawers, Creator Studio → update modal, QR page
node tools/test-graphics.mjs out/ low # every biome on one graphics level (low, medium or high)
node tools/shoot-ui.mjs out/ 800 360  # photographs the in-game screen and measures button sizes and gaps
node tools/shoot-characters.mjs out/ hug,dance,night high   # photographs poses, scenes and light
node tools/test-switch.mjs out/       # changes the graphics level mid-game: the world must come back where you stood
node tools/test-two-ip.mjs out/       # two separate browsers on two addresses: everything that needs both players, live mic included
node tools/check-sounds.mjs           # every sound file, name and credit
node tools/test-cutout.mjs            # checks the bundled background-removal model runs with no CDN requests
```

## Host for two devices without the internet

`node tools/host-two.mjs` builds a demo copy and prints two links: one for this PC and one for another device on the same Wi-Fi. Each start makes a new key, and the shared world disappears when it stops. The network link shows a "not private" page once (Advanced, then Proceed). It is separate from the real world in Firestore.

## Speed

- Only what the camera sees is drawn: `src/world/cull.ts` packs the visible trees, flowers and clouds to the front of each instanced mesh, and the grass covers only the view.
- Every tree kind is one mesh drawn many times; far ones are flat pictures taken at start (`captureImpostors`).
- Characters have a light version (`*-lo.glb`) for play and a detailed one for scenes.
- `src/world/quality.ts` picks the level. On Auto the engine lowers the resolution first, then the level, then holds a steady 30.

## Passcode

There is one shared passcode, and you both enter it with your name. It never appears in the app or this repo:

- The app hashes the passcode into a room id.
- Only rooms that exist in Firestore are accepted, so every other passcode is refused.
- Register your passcode's room once with `node tools/create-room.mjs <passcode>`. Run it again if you ever change the passcode.
- Each name is held by one phone. **Settings → Unpair** frees it. A name also frees itself after its phone has been away for 10 minutes, for example after a reinstall.
- Demo mode (no Firebase) accepts any code, and each code makes its own local world on this PC.

## Build the APK locally (no Android Studio)

```bash
npm run build && npx cap sync android
cd android && JAVA_HOME="C:/Program Files/Unity/Hub/Editor/6000.0.85f1/Editor/Data/PlaybackEngines/AndroidPlayer/OpenJDK" ./gradlew assembleRelease
# -> android/app/build/outputs/apk/release/app-release.apk
```

The build uses the Android SDK that ships with Unity (`android/local.properties`). The SDK there only has build-tools 36, so `android/build.gradle` sets that version.

**Keep `android/release.keystore`.** Its password is in `android/keystore.properties`. Git ignores both files, so back them up together. Updates only install over the old app when they are signed with this same key.

## Build the Windows app

```bash
npm run build && cd desktop && npm install && node node_modules/electron/install.js && npm run dist
# -> release/pc/us-pc-setup.exe (installer) and us-pc-portable.exe (no install)
```

`tools/release.mjs` builds and publishes both the APK and the Windows files (`--no-pc` skips Windows). The exe is not code-signed, so Windows SmartScreen warns the first time.

Personal photos in `public/photos/` are git-ignored, but a build made on a computer that has them **includes them** (they are the portraits that follow each person's mood). So an APK or exe from `tools/release.mjs` carries them, and anyone who can download that release can open them. Built without the folder (a fresh clone, the GitHub workflow), the game shows an uploaded cutout or the person's initial instead.

## Where things live

| What | Where |
|---|---|
| Items, tools, tool tiers | `src/data/items.ts` |
| Shared activities and their places | `src/data/activities.ts` |
| Map, tutorials (pictures: `tools/shoot-tutorial.mjs`) | `src/ui/MapPanel.tsx`, `src/ui/Tour.tsx` |
| Windows app | `desktop/` |
| Biomes, terrain maths, landmarks, bridges | `src/data/biomes.ts` |
| Recipes, anvil tiers, daily quests, Love Star shop, lore | `src/data/craftingRegistry.ts` |
| Rooms, pets, whispers, paint swatches | `src/world/catalog.ts` |
| Terrain chunks + per-biome dressing (zone streaming) | `src/world/BiomeStreamer.ts` |
| Resource nodes per biome, giant co-op nodes | `src/world/nodes.ts` |
| Ruins, runes, chests, braziers, light bridge | `src/world/AbandonedStructures.ts` |
| Two-key / in-rhythm co-op rules | `src/world/CoopTasks.ts` |
| Hotbar, ⋯ inventory, tool wheel, emote button | `src/ui/InventoryHUD.tsx` |
| Station screens, quest board, keepsakes, paint | `src/ui/Stations.tsx` |
| Soundtrack (zone crossfades, ducking) | `src/audio/BiomeAudioManager.ts`, music in `public/audio/bgm/` |
| Sound effects (real CC0 samples) | `src/audio/SoundEffectsManager.ts`, files in `public/audio/sfx/` (credits in `public/audio/CREDITS.txt`) |
| Overworld: homestead camp, collisions, sky/fog blend | `src/world/overworld.ts` |
| Interior: room layouts, hallways, stairs | `src/world/interior.ts` (`LAYOUT`) |
| Engine: camera, joystick, physics, love meter, fade, adaptive DPR | `src/world/engine.ts` |
| Live link (WebRTC peer-to-peer, Firestore fallback) | `src/world/net.ts` |
| Colours, type, menu, drawers and panels | `src/theme-menu.css` |
| In-game screen (HUD) | `src/theme-world.css`, `src/ui/shell.tsx`, `src/ui/ToolArt.tsx` (tool pictures drawn from the 3D tools) |
| Characters: models | `tools/blender/make_characters.py` → `public/models/*.glb` |
| Characters: movement, hair and scarf physics | `src/world/rig.ts` |
| Couple scenes (camera shots, timing) | `src/world/cutscene.ts` |
| Time of day, lamps | `src/world/daylight.ts` (16-minute day; `?tod=0..1` pins it) |
| AO, volumetric shadows, bloom, depth of field, grading | `src/world/post.ts` |
| Kickable balls | `src/world/toys.ts` |
| Surface scans | `tools/make_textures.py` → `public/tex/` |
| Names and capes | `src/config/people.ts` |
| Card text for all games (keep it sweet) | `src/config/content.ts` |
| Mood photos | `public/photos/<who>/<who>-<mood>-N.webp` and `src/config/moodPhotos.ts` |
| Offline cutout model | `public/imgly/` (ISNet quint8 + ONNX runtime) |
| Closed-app notifications | `android/app/src/main/java/com/shaurya/us/UsPoller.java` |
| QR download page | `src/pages/DownloadQR.tsx` (published to GitHub Pages) |

## Data

All data lives in Firestore project `anniversay`, under `us/{sha256(partner code)}`:

- `state/{who}`: presence and mood.
- `events`: the push feed.
- `shared/world`: the shared vault (`inv`), tools and `tiers`, rooms, `paint`, `decor`, nodes, `giants`, pets, cables and wishes. It also holds `stations`, `ruins`, `chests`, `lore`, `bp` (blueprints), `bridges`, `quests` (per day), `visits`, `unlocks` (star shop), `engraved` and `giftbox`.
- `shared/updates`: Creator Studio updates.
- `live/{who}` and `rtc/session`: the live co-op link.

Music is by Kevin MacLeod (incompetech.com) under CC BY 4.0. The credit is shown in Settings and the Vinyl Player. All sound effects are CC0 samples. Surface scans (grass, rock, bark, knit, wood and others) are from Poly Haven, CC0. Icons are Lucide (ISC).

The rules are in `firestore.us.rules`. Add them to the main rules file and deploy, or live sync shows "blocked".

## Release (automatic updates)

The app runs on its own over the internet: its files are bundled in the APK and it syncs through Firebase, so no laptop or local server is needed.

To ship an update to both phones:

```bash
node tools/release.mjs "One line per change"      # add --dry to build without publishing
```

This builds the next build number (`vN`, which is also the Android versionCode), signs it with `android/release.keystore` and publishes it as the latest GitHub Release, `us-app.apk`. Every installed us!! from build 7 on then:

- checks the latest release on start, on resume and every 20 minutes, and shows **A new version of us!! is ready**;
- downloads the APK in-app with **Update now** and opens Android's installer (Android asks once to allow installs from us!!);
- when closed, gets a notification from the 15-minute background poller (`UsPoller.checkUpdate`).

The gate also shows when the two phones are on different builds. The repo must stay **public**: phones read releases without a token.

The solo test copy (`com.shaurya.us.test`, label "us!! test", bot partner) builds with `VITE_SOLO=1 vite build --mode demo` and `US_APP_ID=com.shaurya.us.test`. It never self-updates.

## Old CI notes


`.github/workflows/deploy.yml` builds the signed APK and publishes it as the latest GitHub Release asset `us-app.apk`. It also prints a QR code in the run summary and deploys the QR page to Pages. The Pages site contains only the download page, with no photos.

Add two repo secrets:

- `US_KEYSTORE_B64`: run `base64 -w0 android/release.keystore` and paste the output.
- `US_KS_PASS`: the password from `android/keystore.properties`.
