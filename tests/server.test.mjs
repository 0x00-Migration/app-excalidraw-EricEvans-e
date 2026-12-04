import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createExcalidrawServer, resolveRuntimeDataRoot, resolveSharedServiceSocket } from "../src/backend/server.js";

test("uses the shared private storage mount when Dopame runs each window in a separate sandbox", () => {
  const dataRoot = "/home/tester/.local/share/acde/apps/excalidraw";
  const storageRoot = "/home/tester/.local/share/acde/storage/app-excalidraw";
  assert.equal(
    resolveRuntimeDataRoot(dataRoot, (candidate) => candidate === storageRoot, "linux"),
    storageRoot + "/collaboration",
  );
  assert.equal(resolveRuntimeDataRoot(dataRoot, () => false, "linux"), dataRoot);
});

test("resolves a shared service endpoint inside app data on Unix and to a stable private pipe on Windows", () => {
  assert.equal(
    resolveSharedServiceSocket("/home/tester/.local/share/acde/apps/excalidraw", "linux"),
    "/home/tester/.local/share/acde/apps/excalidraw/service/excalidraw.sock",
  );
  assert.equal(
    resolveSharedServiceSocket("C:\\Users\\tester\\AppData\\Local\\acde\\apps\\excalidraw", "win32"),
    resolveSharedServiceSocket("c:\\users\\tester\\appdata\\local\\acde\\apps\\excalidraw", "win32"),
  );
  assert.match(
    resolveSharedServiceSocket("C:\\Users\\tester\\AppData\\Local\\acde\\apps\\excalidraw", "win32"),
    /^\\\\\.\\pipe\\excalidraw-[a-f0-9]{32}$/,
  );
});

test("serves health and Excalidraw APIs through one HTTP server", async (t) => {
  const dataRoot = await mkdtemp(join(tmpdir(), "excalidraw-server-test-"));
  const { server, close } = createExcalidrawServer({ dataRoot });
  t.after(async () => {
    await close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;

  const health = await fetch(`${origin}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });

  const missingScene = await fetch(`${origin}/api/rooms/room-1/scene`);
  assert.equal(missingScene.status, 404);
});
