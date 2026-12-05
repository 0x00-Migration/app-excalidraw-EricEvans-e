# Excalidraw Dopame repository guidance

## Source and builds

- Read README.md for build commands and contest acceptance steps. Read the design document under docs/superpowers/specs for architecture and known gaps.
- Keep upstream/excalidraw and upstream/excalidraw-room clean at their pinned commits. Store Dopame adaptations in patches/, src/, or tests/.
- bun run prepare:upstream generates files under .cache/upstream. Edit patch sources and rerun the script instead of editing generated files.
- Use acdev 1.2.3 for contest checks. Build the contest package on Linux x86-64. Windows builds are for preview.

## Collaboration scope

- The upstream production app supports network collaboration through https://oss-collab.excalidraw.com and shared cloud storage for encrypted scene data and images.
- The current migration supports multiple windows on one Dopame OS installation. Linux window frontends use a shared Unix socket and application storage. Current VM evidence covers two windows in one VM.
- Cross-machine support is an open task requested on 2026-12-05. Preserve the local mode while assessing a shared network service. Do not describe the app as cross-machine capable until two independent machines share a room and pass collaboration, image, persistence, and read-only share checks.
- If a reachable shared service cannot be used in the test environment, verify and report the same-machine multi-window behavior as the available fallback.

## Verification

- Run node --test "tests/*.test.mjs" for backend, storage, crypto, and link checks.
- Run acdev test tests/excalidraw.e2e.ts for the app flow in a Dopame environment.
- After backend storage changes, test two windows on the stable Dopame VM, close the window that started the service, save from the surviving window, close all windows, then reopen the same room.
- For a cross-machine claim, use two independent Dopame VMs connected to the same network-reachable service. Test live drawing, image transfer, room recovery, read-only shares, and stopping collaboration.

## Documentation

- Keep the contest README aligned with implemented behavior and verified coverage.
- The Excalidraw migration record and shared competition notes live outside this repository. Do not copy the FAQ index into the app repository.
- Keep upstream MIT license and source attribution when changing patches or updating submodules.
