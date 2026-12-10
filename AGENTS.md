# Excalidraw Dopame repository guidance

## Source and builds

- Read [README.md](README.md) for build commands and acceptance steps, and the [migration design](docs/superpowers/specs/2026-12-04-excalidraw-dopame-design.md) for architecture.
- Keep upstream/excalidraw and upstream/excalidraw-room clean at their pinned commits. Store Dopame adaptations in patches/, src/, or tests/.
- bun run prepare:upstream generates files under .cache/upstream. Edit patch sources and rerun the script instead of editing generated files.
- Use acdev 1.2.3 for contest builds, development E2E, and GitHub CI. Build the contest package on Linux x86-64. Windows builds are for preview. CI installs from the [official host](https://dl.0x00.community/agentcomputer/acdev/install.sh).
- The Dopame OS 1209 VM was managed with CES acdev 1.2.3-ces.11. Its GUI runtime requires glibc 2.39. On the Ubuntu 22.04 WSL host, run the desktop application in the guest.
- The optional standalone shared service starts with `bun run collab:server`; it reads `EXCALIDRAW_DATA_DIR`, `EXCALIDRAW_HOST`, `EXCALIDRAW_PORT`, and `EXCALIDRAW_ORIGINS`. Keep it separate from the Dopame app backend.

## Collaboration scope

- The upstream production app supports network collaboration through https://oss-collab.excalidraw.com and shared cloud storage for encrypted scene data and images.
- The default migration mode supports multiple windows on one Dopame OS installation. Linux window frontends use a shared Unix socket and application storage.
- The standalone network service is implemented in `src/backend/standalone.js`. Its origin travels with room and share links. Links override the build default `VITE_EXCALIDRAW_SERVER_URL`, and the link dialog can switch the current app back to local mode.

## Verification

- Run node --test "tests/*.test.mjs" for backend, storage, crypto, and link checks.
- Run `acdev test tests/excalidraw.e2e.ts --workers 1` for the automated app flow in the acdev runtime.
- After backend storage changes, test two windows on the stable Dopame VM, close the window that started the service, save from the surviving window, close all windows, then reopen the same room.
- For cross-machine changes, use two independent Dopame VMs connected to the same network-reachable service. Test live drawing and pointer updates, image transfer, room recovery, read-only shares, and stopping collaboration. Page API results do not verify physical drawing or cursor rendering.
- Preserve the scope of the recorded tests in the README. The 2026-12-05 cross-machine run used page APIs. The user's five-item desktop acceptance used the 1205 image. The earlier 2026-12-10 1209 run covered the collaboration dialog and room history copies. A later full retest used the `eb88146` main package on two 1209 VMs, verified a semantic UI edit syncing to the peer, and separately exercised three manager Actions. The final destructive `stop_collaboration` call timed out at system confirmation, so do not claim its approved isolation branch passed in that run.
- Room history is encrypted and separate from the current scene file. Each room retains at most 20 changed revisions and 16 MiB. Creating a history copy uses a new room ID and encryption key.

## Documentation

- Keep the contest README aligned with implemented behavior and verified coverage.
- Keep implementation plans, the local migration log, competition FAQ and indexes, screenshots, and post drafts in the competition workspace outside this repository. Commit project source, tests, and documentation for building, deploying, using, or verifying the app.
- Keep upstream MIT license and source attribution when changing patches or updating submodules.
