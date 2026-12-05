import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  collaborationApiUrl,
  getCollaborationServerUrl,
  normalizeCollaborationServerUrl,
  resolveCollaborationServerUrl,
} from "../src/dopame/collaboration-server.js";

test("normalizes a collaboration server to an HTTP origin", () => {
  assert.equal(
    normalizeCollaborationServerUrl("https://collab.example.test:9443/"),
    "https://collab.example.test:9443",
  );
  assert.equal(normalizeCollaborationServerUrl("http://127.0.0.1:9001"), "http://127.0.0.1:9001");
});

test("rejects unsafe or non-origin collaboration server URLs", () => {
  for (const value of [
    "javascript:alert(1)",
    "data:text/plain,invalid",
    "https://user:pass@collab.example.test",
    "https://collab.example.test/path",
    "https://collab.example.test/?tenant=1",
    "https://collab.example.test/#room",
  ]) {
    assert.throws(() => normalizeCollaborationServerUrl(value), TypeError, value);
  }
});

test("resolves server origin from link, build setting, then app origin", () => {
  assert.equal(
    resolveCollaborationServerUrl({
      linkServerUrl: "https://room.example.test:9443",
      configuredServerUrl: "https://build.example.test",
      appOrigin: "http://acde.local",
    }),
    "https://room.example.test:9443",
  );
  assert.equal(
    resolveCollaborationServerUrl({
      linkServerUrl: null,
      configuredServerUrl: "https://build.example.test/",
      appOrigin: "http://acde.local",
    }),
    "https://build.example.test",
  );
  assert.equal(
    resolveCollaborationServerUrl({
      linkServerUrl: null,
      configuredServerUrl: null,
      appOrigin: "http://acde.local",
    }),
    "http://acde.local",
  );
});

test("builds room and share API URLs from one collaboration origin", () => {
  const origin = "https://collab.example.test:9443";
  assert.equal(
    collaborationApiUrl("/api/rooms/room-1/scene", origin),
    "https://collab.example.test:9443/api/rooms/room-1/scene",
  );
  assert.equal(
    collaborationApiUrl("/api/shares/share-1/files/image-1", origin),
    "https://collab.example.test:9443/api/shares/share-1/files/image-1",
  );
});

test("reads the per-link server from the app window URL", () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    location: {
      origin: "http://acde.local",
      search: "?server=http%3A%2F%2F10.0.2.2%3A19001",
    },
  };
  try {
    assert.equal(getCollaborationServerUrl(), "http://10.0.2.2:19001");
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test("formats local links without a server parameter using the app window origin", async () => {
  const { formatDopameLink } = await import("../src/dopame/links.js");
  const originalWindow = globalThis.window;
  globalThis.window = { location: { origin: "http://acde.local" } };
  try {
    assert.equal(
      formatDopameLink({
        kind: "room",
        id: "room123",
        key: "AAAAAAAAAAAAAAAAAAAAAA",
        serverUrl: "http://acde.local",
      }),
      "excalidraw://room/room123#AAAAAAAAAAAAAAAAAAAAAA",
    );
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test("routes patched storage and Socket.IO through the shared origin helper", async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const patch = await readFile(resolve(root, "patches/0006-network-collaboration.patch"), "utf8");
  const windowPatch = await readFile(resolve(root, "patches/0004-dopame-window-flows.patch"), "utf8");
  assert.match(patch, /collaborationApiUrl\("\/api\/rooms\//);
  assert.match(patch, /collaborationApiUrl\("\/api\/shares\//);
  assert.match(patch, /collaborationApiUrl\(fileUrl\(/);
  assert.match(patch, /socketIOClient\(serverUrl,/);
  assert.match(patch, /formatDopameLink\(/);
  assert.match(windowPatch, /window\.location\.search \+ `#room=/);
});
