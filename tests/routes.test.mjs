import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import express from "express";
import { createFileStorage } from "../src/backend/storage.js";
import { createApiRouter } from "../src/backend/routes.js";

async function withApi(run) {
  const dataRoot = await mkdtemp(join(tmpdir(), "excalidraw-routes-test-"));
  const app = express();
  app.use("/api", createApiRouter(createFileStorage(dataRoot)));
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}/api`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await rm(dataRoot, { recursive: true, force: true });
  }
}

test("stores room scenes and returns a conflict for a stale revision", async () => {
  await withApi(async (api) => {
    const scene = {
      sceneVersion: 10,
      iv: "AAAAAAAAAAAAAAAA",
      ciphertext: "AAAAAAAAAAAAAAAAAAAAAA",
    };
    const saved = await fetch(`${api}/rooms/room-1/scene`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: 0, scene }),
    });
    assert.equal(saved.status, 201);
    assert.deepEqual(await saved.json(), { status: "saved", revision: 1 });

    const conflict = await fetch(`${api}/rooms/room-1/scene`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: 0, scene: { ...scene, sceneVersion: 11 } }),
    });
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), {
      status: "conflict",
      revision: 1,
      scene: { formatVersion: 1, revision: 1, ...scene },
    });

    const loaded = await fetch(`${api}/rooms/room-1/scene`);
    assert.equal(loaded.status, 200);
    assert.deepEqual(await loaded.json(), { formatVersion: 1, revision: 1, ...scene });
  });
});

test("lists encrypted room history and retrieves one prior revision", async () => {
  await withApi(async (api) => {
    const first = { sceneVersion: 1, iv: "AAAAAAAAAAAAAAAA", ciphertext: "AAAAAAAAAAAAAAAAAAAAAA" };
    const second = { ...first, sceneVersion: 2, ciphertext: "AgICAgICAgICAgICAgICAgICAgICAgIC" };
    const initial = await fetch(`${api}/rooms/room-history/scene`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: 0, scene: first }),
    });
    assert.equal(initial.status, 201);
    const saved = await fetch(`${api}/rooms/room-history/scene`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: 1, scene: second }),
    });
    assert.equal(saved.status, 201);

    const history = await fetch(`${api}/rooms/room-history/history`);
    assert.equal(history.status, 200);
    const { revisions } = await history.json();
    assert.equal(revisions.length, 1);
    assert.equal(revisions[0].revision, 1);
    assert.equal(revisions[0].sceneVersion, 1);

    const previous = await fetch(`${api}/rooms/room-history/history/1`);
    assert.equal(previous.status, 200);
    assert.deepEqual(await previous.json(), {
      formatVersion: 1,
      revision: 1,
      ...first,
      savedAt: revisions[0].savedAt,
    });
    assert.equal((await fetch(`${api}/rooms/room-history/history/2`)).status, 404);
    assert.equal((await fetch(`${api}/rooms/room-history/history/invalid`)).status, 400);
    assert.equal((await fetch(`${api}/rooms/unknown/history`)).status, 200);
    assert.deepEqual(await (await fetch(`${api}/rooms/unknown/history`)).json(), { revisions: [] });
  });
});

test("stores and serves encrypted room and share image bytes", async () => {
  await withApi(async (api) => {
    const roomImage = Uint8Array.from([0, 2, 128, 255]);
    const roomUpload = await fetch(`${api}/rooms/room-1/files/image-1`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: roomImage,
    });
    assert.equal(roomUpload.status, 204);
    const roomDownload = await fetch(`${api}/rooms/room-1/files/image-1`);
    assert.deepEqual(new Uint8Array(await roomDownload.arrayBuffer()), roomImage);

    const shareCreate = await fetch(`${api}/shares`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload: "AAAAAAAAAAAAAAAAAAAAAA", fileIds: ["image-1"] }),
    });
    assert.equal(shareCreate.status, 201);
    const { shareId } = await shareCreate.json();

    const shareFile = await fetch(`${api}/shares/${shareId}/files/image-1`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: roomImage,
    });
    assert.equal(shareFile.status, 204);

    const publish = await fetch(`${api}/shares/${shareId}/publish`, { method: "POST" });
    assert.equal(publish.status, 200);
    const shared = await fetch(`${api}/shares/${shareId}`);
    assert.equal(shared.status, 200);
    assert.equal(await shared.text(), "AAAAAAAAAAAAAAAAAAAAAA");
    const sharedFile = await fetch(`${api}/shares/${shareId}/files/image-1`);
    assert.deepEqual(new Uint8Array(await sharedFile.arrayBuffer()), roomImage);
  });
});

test("does not reveal a share before every declared image has arrived", async () => {
  await withApi(async (api) => {
    const create = await fetch(`${api}/shares`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload: "AAAAAAAAAAAAAAAAAAAAAA", fileIds: ["missing-file"] }),
    });
    const { shareId } = await create.json();

    const publish = await fetch(`${api}/shares/${shareId}/publish`, { method: "POST" });
    assert.equal(publish.status, 409);
    assert.equal((await fetch(`${api}/shares/${shareId}`)).status, 404);
  });
});

test("rejects invalid path identifiers and malformed scene payloads", async () => {
  await withApi(async (api) => {
    const invalidId = await fetch(`${api}/rooms/%2e%2e%2foutside/scene`);
    assert.equal(invalidId.status, 400);

    const invalidScene = await fetch(`${api}/rooms/room-1/scene`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: 0, scene: { sceneVersion: -1 } }),
    });
    assert.equal(invalidScene.status, 400);
  });
});

test("returns client error statuses for missing or invalid share uploads", async () => {
  await withApi(async (api) => {
    const missing = await fetch(`${api}/shares/not-found/files/image-1`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: Uint8Array.from([1]),
    });
    assert.equal(missing.status, 404);

    const invalidPayload = await fetch(`${api}/shares`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload: "A", fileIds: [] }),
    });
    assert.equal(invalidPayload.status, 400);

    const nonCanonicalPayload = await fetch(`${api}/shares`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload: "AAAAAAAAAAAAAAAAAAAAAB", fileIds: [] }),
    });
    assert.equal(nonCanonicalPayload.status, 400);

    const create = await fetch(`${api}/shares`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload: "AAAAAAAAAAAAAAAAAAAAAA", fileIds: ["image-1"] }),
    });
    const { shareId } = await create.json();
    const undeclared = await fetch(`${api}/shares/${shareId}/files/other-image`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: Uint8Array.from([1]),
    });
    assert.equal(undeclared.status, 400);

    const incomplete = await fetch(`${api}/shares/${shareId}/publish`, { method: "POST" });
    assert.equal(incomplete.status, 409);
  });
});
