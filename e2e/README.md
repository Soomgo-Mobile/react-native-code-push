# E2E Testing Guide

End-to-end tests for `react-native-code-push` using [Speedrun](https://github.com/hubastard/speedrun) on both iOS and Android. The flows are written in Maestro's YAML format, which Speedrun runs as is.

## Prerequisites

- **Node.js** (v18+)
- **Speedrun** (CI pins v0.4.19) — `curl -fsSL https://raw.githubusercontent.com/hubastard/speedrun/v0.4.19/install.sh | SPEEDRUN_VERSION=v0.4.19 bash`
- **iOS**: Xcode with a booted iOS Simulator
- **Android**: Android SDK with a running emulator or a connected device
- An example app set up under `Examples/` (e.g. `RN0840`)
- Expo SDK 54–56 apps require Node.js 20.19+; SDK 57 requires Node.js 22.13+. SDK 56/57 iOS builds need iOS 16.4+ and Xcode 26.4+.

## Quick Start

```bash
# Full run (build + test)
npm run e2e -- --app RN0840 --platform ios

# Skip build, run test flows only
npm run e2e -- --app RN0840 --platform ios --maestro-only

# Both platforms at once, on a booted simulator and a connected Android device
npm run e2e -- --app RN0840 --platform both
```

### Expo Example App

```bash
# Full run for Expo SDK 57 example app
npm run e2e -- --app Expo57 --framework expo --platform ios

# Flow-only run for Expo example app
npm run e2e -- --app Expo55Beta --framework expo --platform ios --maestro-only
```

### Running Both Platforms

`--platform both` runs the two platforms' scenarios side by side out of one checkout. It needs
a booted iOS Simulator and a running Android emulator or connected device at the same time,
because each platform drives its own.

Everything a run writes is per platform: the app entry (`App.ios.tsx` / `App.android.tsx`), the
mock server port (18081 / 18082) and the data it serves, the artifact record, the CLI output
root under the app's `build/`, and the temp directory each CLI invocation runs in. Nothing is
serialized between the two pipelines.

Two things stay sequential and up front: the native builds, which share the app directory and
its `node_modules`, and the one-time watchman reset and library sync.

Both pipelines write to one terminal. The runner's own phase banners and the mock server lines
carry the platform they belong to; output from the processes they spawn — gradle, xcodebuild,
speedrun — arrives as it is. A failing platform does not cut the other one short: both verdicts
are reported and the run exits non-zero if either failed.

Running both halves the wall clock at the cost of sharing one machine's CPU between two
simulators, two bundlers and two Speedrun agents. If the timing-sensitive scenarios start
flaking under that load, `--exclude-timing-sensitive` and `--retry-count` are the levers.

## CLI Options

| Option | Required | Description |
|---|---|---|
| `--app <name>` | Yes | Example app directory name (e.g. `RN0840`) |
| `--platform <type>` | Yes | `ios`, `android`, or `both` to run the two platforms side by side |
| `--framework <type>` | No | Use `expo` for Expo example apps |
| `--simulator <name>` | No | iOS simulator name or UDID (auto-detects booted simulator, defaults to "iPhone 16"). The app is built for and the flows run on this simulator |
| `--maestro-only` | No | Skip build step, only run test flows (name kept from the Maestro era) |
| `--exclude-timing-sensitive` | No | Skip timing-sensitive optional scenarios (`03`, `04`, `06`). Default: off, so local runs include them |

## What It Does

The test runner (`e2e/run.ts`) executes these phases in order:

### Phase 1 — Basic Flows (`flows/`)

1. **Prepare config** — Writes `App.<platform>.tsx` from `App.tsx`, pointed at that platform's local mock server, and copies `code-push.config.local.ts` to the app directory. Metro resolves the platform extension ahead of the plain name, so `App.tsx` itself is never modified and each platform has an entry the other cannot touch.
2. **Build app** — Builds the example app in Release mode and installs it on the simulator/emulator. The export hooks run inside that build, so the bundle they wrote out is then compared with the bundle inside the built app, and the `binary-patch-base.json` record beside it is checked against the same hash and binary version. The check runs only for an app that applies the hook for the platform being built (`codepush-export.gradle` in its `android/app/build.gradle`, `export-embedded-bundle.sh` as an Xcode build phase) — `RN0840` is the one that does today, and every other app is skipped with a log line. For an app that does apply it, a missing or mismatched export fails the run. A `--maestro-only` run builds nothing of its own, so it too is skipped when it finds no export.
3. **Prepare bundle** — Creates release history and bundles v1.0.1 using `npx code-push release`.
4. **Start mock server** — Starts a local HTTP server that serves bundles and release history JSON: port 18081 for iOS, 18082 for Android.
5. **Run test flows** — Uses `speedrun test` on both platforms. iOS runs with `--animations normal`; on failure, Speedrun's debug output is under `e2e/reports/debug/<platform>/`:
   - `01-app-launch` — Verifies the app launches and UI elements are present.
   - `02-restart-no-crash` — Taps Restart, confirms app doesn't crash.
   - `03-update-flow` — Clears any previous update, triggers sync, verifies update installs (shows "UPDATED!") and metadata shows `METADATA_V1.0.1`.

### Phase 2 — Rollback to Binary (`flows-rollback/`)

6. **Disable release** — Disables v1.0.1 via `npx code-push update-history -e false`.
7. **Run rollback flow** — `01-rollback`: Launches app with the update installed, triggers sync. The library detects the disabled release and automatically rolls back to the binary version.

### Phase 3 — Partial Rollback (`flows-partial-rollback/`)

8. **Prepare two releases** — Bundles v1.0.1 and v1.0.2 with different content (using release markers for unique hashes).
9. **Update to latest** — `01-update-to-latest`: Starts from binary, syncs to v1.0.2, verifies `METADATA_V1.0.2`.
10. **Disable v1.0.2 only** — Disables only v1.0.2 via `npx code-push update-history`.
11. **Rollback to previous update** — `02-rollback-to-previous`: Verifies the app rolls back from v1.0.2 to v1.0.1 (not to the binary).

### Phase 4 — Optional Install Modes (`flows-optional/`)

12. **Prepare optional release per scenario** — For each scenario, recreates history and deploys a non-mandatory release (`-m false`) using `npx code-push release`. Scenarios `05` and `06` also pass `--minimum-background-duration`, so the release itself carries the wait.
13. **Run optional update flows** — Verifies optional updates are applied when:
   - `01-optional-update-on-relaunch` — The app is killed and relaunched.
   - `02-optional-update-on-restart-button` — The in-app "Restart app" button is pressed.
   - `03-optional-update-on-resume-after-20s` — Verifies `ON_NEXT_RESUME` applies the update when the app returns to foreground after staying in background for at least 20 seconds. Runs unless `--exclude-timing-sensitive` is passed.
   - `04-optional-update-on-suspend-after-20s` — Verifies `ON_NEXT_SUSPEND` applies the update while the app stays in background for at least 20 seconds, so the updated bundle is visible on the next foreground. Runs unless `--exclude-timing-sensitive` is passed.
   - `05-optional-update-on-resume-history-0s-over-sync-20s` — Verifies a release published with `--minimum-background-duration 0` is applied on the first resume even though the app's `sync` asked for 20 seconds: the release's value wins.
   - `06-optional-update-on-resume-history-20s-over-sync-0s` — Verifies a release published with `--minimum-background-duration 20` is not applied after a 2 second background and is applied after 20 seconds, even though the app's `sync` asked for no wait. Runs unless `--exclude-timing-sensitive` is passed.

### Phase 6 — Binary Patch Updates (`flows-binary-patch/`)

14. **Extract the base bundle** — Copies the JS bundle out of the app that is installed on the device (the APK's `assets/` on Android, the `.app` on iOS). A binary patch only applies to the exact bytes that shipped in the binary, so nothing else can stand in for it.
15. **Publish and install one release per scenario** — Each scenario releases with `--binary-bundle-path`, breaks the published patch where it wants it broken, and installs the update with `01-install-update`, which verifies the app shows `UPDATED!` and `METADATA_V<version>`:
   - `1.3.1` — Patch update installs on top of the app binary.
   - `1.3.2` — Patch update carrying an image asset installs.
   - `1.3.3` — Patch computed against a stale base bundle falls back to the full update.
   - `1.3.4` — Patch whose compressed body is corrupt falls back.
   - `1.3.9` — Patch that restores a bundle its manifest does not describe falls back.
   - `1.3.5` — Patch whose header is corrupt falls back.
   - `1.3.6` — Patch archive built for the other platform falls back.
   - `1.3.7` — One pre-built bundle (`bundle` once, `release --skip-bundle` twice, with the base bundle passed to only one of the two) installs as a patch from the history that carries a patch URL, and in full from the history that does not.
   - `1.3.8` — `02-ui-responsive-during-install`: the app answers taps while the patch is being downloaded and applied. Runs unless `--exclude-timing-sensitive` is passed.

A patch install and a fallback to the full archive install the same contents, so they look identical on screen. What tells them apart is which archives the app asked the mock server for, which every scenario asserts: `[binary-patch]` for a patch install, `[binary-patch, full]` for a fallback, `[full]` for a release published without a patch.

### Phase 7 — Asset Diff Updates (`flows-asset-diff/`)

16. **Install the base update** — Releases a base version with a binary patch and assets, and installs it with the Phase 6 install flow. Every release in this phase ships a 64KB asset shared by all of them plus one small asset of its own, so a base and its update always share one asset, differ in one, and drop one.
17. **Publish the update and its asset diff** — The next release joins the same history. The local config provides `bundleDownloader`, so the release downloads the base's full archive and publishes an asset diff archive alongside the full and patch archives, recording it in the history as `diffPackages`. Before anything is installed, the runner asserts the diff at the artifact level: the shared asset stayed out, the new asset travels in it, the deletion manifest (`hotcodepush.json`) names the asset the update dropped, and its bundle patch was computed against the base release's bundle - not the binary's, which the patch archive uses - and came out smaller than the patch archive's.
   - `1.4.1 → 1.4.2` — A client running the base installs the update with `01-update-from-installed`, downloading the diff archive alone. The merged contents have to reproduce the released package hash, which is what proves the deletion and the overlay actually happened on the device.
   - `1.4.2` from the binary — With the diff release still standing, a client starting over from the binary holds no installed update, so it installs through the patch archive as if the diff had never been published.
   - `1.4.3 → 1.4.4` — A diff whose shipped asset is corrupted downloads and merges, fails the package verification, and falls back to the patch archive: an asset-side failure, which the patch archive - carrying every asset - is not implicated in.
   - `1.4.5 → 1.4.6` — A diff whose bundle patch restores a bundle its manifest does not promise falls back to the patch archive: the diff patches the installed update's bundle and the patch archive the binary's, so a failure in one says nothing about the other.
   - `1.4.7 → 1.4.8` — A diff whose manifest names no files to delete is refused by the merge rather than merged past, because the CLI writes that key on every release: an asset-side failure too, so the patch archive is the next rung.

A diff install and its fallbacks all install the same contents, so every scenario again asserts the downloaded archives: `[asset-diff]` for a diff install, `[binary-patch]` for a client the diff cannot serve, and `[asset-diff, binary-patch]` for a diff that fails, wherever it failed. Every scenario also asserts the result the app's `onUpdateArchiveResult` callback was told, down to the archives and fallback reasons of each attempt: the prepared config injects a probe that reports the result to the mock server as a request of its own, so the restart that follows an install cannot take it away.

## Architecture

```
e2e/
├── run.ts                  # Main orchestration script
├── config.ts               # Paths, ports, host configuration
├── tsconfig.json
├── mock-server/
│   └── server.ts           # Express static file server per platform (18081/18082), records every request
├── templates/
│   └── code-push.config.local.ts  # Filesystem-based CodePush config
├── helpers/
│   ├── prepare-config.ts   # Writes App.<platform>.tsx (host, E2E buttons, archive result probe), copies config
│   ├── prepare-bundle.ts   # Runs code-push CLI to create bundles
│   ├── build-app.ts        # Builds iOS/Android in Release mode
│   ├── artifact-storage.ts # Asserts where the CLI stored bundles and release histories
│   ├── download-order.ts   # Turns the server's request log into the archives the app downloaded
│   ├── binary-patch-fixtures.ts  # Base bundle extraction and broken patch archives
│   ├── binary-patch-phase.ts     # Binary patch scenario matrix
│   ├── asset-diff-fixtures.ts    # Published diff archive assertions and corruption
│   ├── asset-diff-phase.ts       # Asset diff scenario matrix
│   └── embedded-bundle-export.ts # Asserts the export hooks wrote the bundle the binary ships
├── flows/                  # Phase 1: basic flows
├── flows-rollback/         # Phase 2: rollback to binary
├── flows-partial-rollback/ # Phase 3: partial rollback (v1.0.2 → v1.0.1)
├── flows-optional/         # Phase 4: optional install mode verification
├── flows-binary-patch/     # Phase 6: binary patch install and fallback
├── flows-asset-diff/       # Phase 7: asset diff install on top of an installed update
└── scripts/
    └── sleep.js            # runScript helper for deterministic waits
```

### Mock Server

Instead of a real CodePush server, tests use a local Express server that serves:
- **Bundles**: `mock-server/data/{platform}/bundles/{platform}/{identifier}/full-bundle/{packageHash}` and `mock-server/data/{platform}/bundles/{platform}/{identifier}/{artifactType}/{targetBinaryVersion}/`
- **Release history**: `mock-server/data/{platform}/histories/{platform}/{identifier}/{version}.json`

Each platform serves a root of its own so a run covering both can empty one platform's data between scenarios without touching the other's.

The `code-push.config.local.ts` template routes all CLI operations (upload, history read/write) to this local filesystem, and the app's `CODEPUSH_HOST` is patched to point at the mock server. It uses the uploader's artifact metadata for the storage key, so its layout does not depend on archive filenames.

The server records every request it answers. Reading that log back is how the runner tells apart cases the screen cannot: which update archives the app downloaded, in which order, and what the app's own `onUpdateArchiveResult` callback was told - the injected probe reports that result as a request of its own.

When the config template is given `E2E_ARTIFACT_LOG_PATH`, it also records every artifact it stores (outside the served directory), which the runner reads back to assert that bundles and release histories keep landing under their metadata-based paths.

### Release Markers

When creating multiple releases with identical source code (e.g. v1.0.1 and v1.0.2), the bundled JavaScript would produce the same hash, causing CodePush to treat them as the same update. To avoid this, the runner injects `console.log("E2E_MARKER_{version}")` into `App.<platform>.tsx` before each release, which survives minification and produces unique bundle hashes.

## Troubleshooting

- **Build fails with signing error (iOS)**: The setup script sets `SUPPORTED_PLATFORMS = iphonesimulator` and disables code signing. Make sure the example app was set up with `scripts/setupExampleApp`.
- **Speedrun can't find the app**: Ensure the simulator/emulator is booted before running. For iOS, the script auto-detects the booted simulator.
- **Android network error**: Android emulators use `10.0.2.2` to reach the host machine's localhost. This is handled automatically by the config. A phone connected over adb has no such alias, so the runner forwards the mock server port onto the device (`adb reverse`) and points the app at its own localhost instead. Set `E2E_ANDROID_MOCK_SERVER_HOST` to override either default.
- **Update not applying**: Check that the mock server is running (18081 for iOS, 18082 for Android) and that `mock-server/data/{platform}/` contains the expected bundle and history files.
