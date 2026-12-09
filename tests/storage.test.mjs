import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createFileStorage } from "../src/backend/storage.js";

const encryptedIv = "AAAAAAAAAAAAAAAA";
const encryptedBlock = "AAAAAAAAAAAAAAAAAAAAAA";

async function withStorage(run) {
  const dataRoot = await mkdtemp(join(tmpdir(), "excalidraw-storage-test-"));
  try {
    await run(createFileStorage(dataRoot), dataRoot);
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
}

test("returns no room scene before the first collaboration save", async () => {
  await withStorage(async (storage, dataRoot) => {
    assert.equal(await storage.getScene("room-1"), null);
    assert.equal(await storage.getRoomFile("room-1", "image-1"), null);
    assert.equal(await storage.getShare("share-1"), null);
    assert.equal(await storage.getShareFile("share-1", "image-1"), null);
    await assert.rejects(lstat(join(dataRoot, "rooms")), { code: "ENOENT" });
    await assert.rejects(lstat(join(dataRoot, "shares")), { code: "ENOENT" });
  });
});

test("saves and reloads encrypted room scenes with a server revision", async () => {
  await withStorage(async (storage) => {
    const scene = { sceneVersion: 17, iv: encryptedIv, ciphertext: encryptedBlock };

    const saved = await storage.saveScene("room-1", scene, 0);

    assert.deepEqual(saved, { status: "saved", revision: 1 });
    assert.deepEqual(await storage.getScene("room-1"), {
      formatVersion: 1,
      revision: 1,
      ...scene,
    });
  });
});

test("keeps recent encrypted room revisions separate from the current scene", async () => {
  await withStorage(async (storage) => {
    const first = { sceneVersion: 1, iv: encryptedIv, ciphertext: encryptedBlock };
    const second = { sceneVersion: 2, iv: encryptedIv, ciphertext: encryptedBlock };
    const third = { sceneVersion: 3, iv: encryptedIv, ciphertext: encryptedBlock };

    await storage.saveScene("room-history", first, 0);
    await storage.saveScene("room-history", second, 1);
    await storage.saveScene("room-history", third, 2);

    assert.deepEqual(await storage.getScene("room-history"), {
      formatVersion: 1,
      revision: 3,
      ...third,
    });
    const history = await storage.getSceneHistory("room-history");
    assert.deepEqual(history.map(({ revision, sceneVersion }) => ({ revision, sceneVersion })), [
      { revision: 2, sceneVersion: 2 },
      { revision: 1, sceneVersion: 1 },
    ]);
    assert.ok(history.every(({ savedAt }) => Number.isSafeInteger(savedAt)));
    assert.deepEqual(await storage.getSceneRevision("room-history", 1), {
      formatVersion: 1,
      revision: 1,
      ...first,
      savedAt: history[1].savedAt,
    });
    assert.equal(await storage.getSceneRevision("room-history", 3), null);
  });
});

test("does not add duplicate history entries for repeated snapshots", async () => {
  await withStorage(async (storage) => {
    const unchanged = { sceneVersion: 2, iv: encryptedIv, ciphertext: encryptedBlock };
    const first = {sceneVersion: 1, iv: encryptedIv, ciphertext: "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB"};
    const second = {...unchanged, ciphertext: "AgICAgICAgICAgICAgICAgICAgICAgIC"};
    await storage.saveScene("room-history-repeat", first, 0);
    await storage.saveScene("room-history-repeat", second, 1);
    const saved = await storage.saveScene("room-history-repeat", second, 2);

    assert.equal(saved.revision, 3);
    assert.deepEqual(
      (await storage.getSceneHistory("room-history-repeat")).map(({ revision }) => revision),
      [1],
    );
  });
});

test("stores room history separately from the compatible current scene format", async () => {
  await withStorage(async (storage, dataRoot) => {
    await storage.saveScene("room-history-files", {
      sceneVersion: 1, iv: encryptedIv, ciphertext: encryptedBlock,
    }, 0);
    await storage.saveScene("room-history-files", {
      sceneVersion: 2, iv: encryptedIv, ciphertext: encryptedBlock,
    }, 1);

    const sceneFile = JSON.parse(await readFile(join(dataRoot, "rooms", "room-history-files", "scene.json"), "utf8"));
    const historyFile = JSON.parse(await readFile(join(dataRoot, "rooms", "room-history-files", "history.json"), "utf8"));
    assert.equal(Object.hasOwn(sceneFile, "history"), false);
    assert.equal(historyFile.formatVersion, 1);
    assert.deepEqual(historyFile.revisions.map(({ revision }) => revision), [1]);
  });
});

test("caps the number of retained room revisions", async () => {
  await withStorage(async (storage) => {
    let revision = 0;
    for (let sceneVersion = 1; sceneVersion <= 25; sceneVersion++) {
      const result = await storage.saveScene(
        "room-history-limit",
        { sceneVersion, iv: encryptedIv, ciphertext: encryptedBlock },
        revision,
      );
      revision = result.revision;
    }

    const history = await storage.getSceneHistory("room-history-limit");
    assert.equal(history.length, 20);
    assert.equal(history[0].revision, 24);
    assert.equal(history.at(-1).revision, 5);
  });
});

test("enforces a separate history budget for each room", async () => {
  await withStorage(async (_storage, dataRoot) => {
    const maxHistoryBytes = 512;
    const storage = createFileStorage(dataRoot, { maxHistoryBytes });
    const scene = (sceneVersion) => ({
      sceneVersion,
      iv: encryptedIv,
      ciphertext: Buffer.alloc(64, sceneVersion).toString("base64url"),
    });
    const roomIds = ["room-budget-a", "room-budget-b"];
    for (const roomId of roomIds) {
      await storage.saveScene(roomId, scene(1), 0);
      await storage.saveScene(roomId, scene(2), 1);
      const archive = await readFile(join(dataRoot, "rooms", roomId, "history.json"));
      assert.ok(archive.byteLength <= maxHistoryBytes);
      assert.deepEqual((await storage.getSceneHistory(roomId)).map(({revision}) => revision), [1]);
    }
  });
});

test("drops room history when its configured storage budget is zero", async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), "excalidraw-history-budget-test-"));
  try {
    const storage = createFileStorage(dataRoot, { maxHistoryBytes: 0 });
    await storage.saveScene("room-history-budget", {
      sceneVersion: 1,
      iv: encryptedIv,
      ciphertext: encryptedBlock,
    }, 0);
    await storage.saveScene("room-history-budget", {
      sceneVersion: 2,
      iv: encryptedIv,
      ciphertext: encryptedBlock,
    }, 1);

    assert.deepEqual(await storage.getSceneHistory("room-history-budget"), []);
    assert.equal((await storage.getScene("room-history-budget")).sceneVersion, 2);
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test("reads legacy room scenes that have no history metadata", async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), "excalidraw-legacy-scene-test-"));
  try {
    const roomDirectory = join(dataRoot, "rooms", "room-legacy");
    const scene = {
      formatVersion: 1,
      revision: 1,
      sceneVersion: 8,
      iv: encryptedIv,
      ciphertext: encryptedBlock,
    };
    await mkdir(roomDirectory, { recursive: true });
    await writeFile(join(roomDirectory, "scene.json"), JSON.stringify(scene));

    const storage = createFileStorage(dataRoot);
    assert.deepEqual(await storage.getScene("room-legacy"), scene);
    assert.deepEqual(await storage.getSceneHistory("room-legacy"), []);
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test("moves embedded room history into separate storage on the next scene save", async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), "excalidraw-embedded-history-test-"));
  try {
    const roomDirectory = join(dataRoot, "rooms", "room-legacy-history");
    const oldRevision = {
      revision: 1,
      sceneVersion: 1,
      iv: encryptedIv,
      ciphertext: encryptedBlock,
      savedAt: 1000,
    };
    await mkdir(roomDirectory, { recursive: true });
    await writeFile(join(roomDirectory, "scene.json"), JSON.stringify({
      formatVersion: 1,
      revision: 2,
      sceneVersion: 2,
      iv: encryptedIv,
      ciphertext: encryptedBlock,
      history: [oldRevision],
    }));

    const storage = createFileStorage(dataRoot);
    const current = await storage.getScene("room-legacy-history");
    assert.equal(Object.hasOwn(current, "history"), false);
    await storage.saveScene("room-legacy-history", {
      sceneVersion: 3,
      iv: encryptedIv,
      ciphertext: encryptedBlock,
    }, 2);

    const history = await storage.getSceneHistory("room-legacy-history");
    assert.deepEqual(history.map(({ revision }) => revision), [2, 1]);
    assert.equal(Object.hasOwn(
      JSON.parse(await readFile(join(roomDirectory, "scene.json"), "utf8")),
      "history",
    ), false);
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test("retains older fitting revisions when a larger scene cannot enter the history budget", async () => {
  await withStorage(async (unusedStorage, dataRoot) => {
    const storage = createFileStorage(dataRoot, { maxHistoryBytes: 512 });
    const scene = { sceneVersion: 1, iv: encryptedIv, ciphertext: encryptedBlock };
    await storage.saveScene("room-limit", scene, 0);
    let revision = 1;
    for (const sceneVersion of [2, 3]) {
      revision = (await storage.saveScene("room-limit", {
        ...scene, sceneVersion, ciphertext: Buffer.alloc(600).toString("base64url"),
      }, revision)).revision;
    }
    await storage.saveScene("room-limit", { ...scene, sceneVersion: 4 }, revision);
    assert.deepEqual((await storage.getSceneHistory("room-limit")).map(({ revision }) => revision), [1]);
  });
});

test("rejects stale room revisions without overwriting the current scene", async () => {
  await withStorage(async (storage) => {
    const first = { sceneVersion: 1, iv: encryptedIv, ciphertext: encryptedBlock };
    const stale = { sceneVersion: 2, iv: encryptedIv, ciphertext: encryptedBlock };
    await storage.saveScene("room-1", first, 0);

    const conflict = await storage.saveScene("room-1", stale, 0);

    assert.deepEqual(conflict, {
      status: "conflict",
      revision: 1,
      scene: { formatVersion: 1, revision: 1, ...first },
    });
    assert.deepEqual(await storage.getScene("room-1"), {
      formatVersion: 1,
      revision: 1,
      ...first,
    });
  });
});

test("serializes concurrent scene writes against the same base revision", async () => {
  await withStorage(async (storage, dataRoot) => {
    const secondStorage = createFileStorage(dataRoot);
    const first = { sceneVersion: 1, iv: encryptedIv, ciphertext: encryptedBlock };
    const second = { sceneVersion: 2, iv: encryptedIv, ciphertext: encryptedBlock };

    const results = await Promise.all([
      storage.saveScene("room-1", first, 0),
      secondStorage.saveScene("room-1", second, 0),
    ]);

    assert.equal(results.filter((result) => result.status === "saved").length, 1);
    assert.equal(results.filter((result) => result.status === "conflict").length, 1);
    assert.equal((await storage.getScene("room-1")).revision, 1);
  });
});

test("persists encrypted room images and reports missing files", async () => {
  await withStorage(async (storage) => {
    const encryptedFile = Uint8Array.from([0, 1, 127, 128, 255]);

    assert.equal(await storage.getRoomFile("room-1", "image-1"), null);
    await storage.putRoomFile("room-1", "image-1", encryptedFile);
    const loaded = await storage.getRoomFile("room-1", "image-1");

    assert.deepEqual(new Uint8Array(loaded), encryptedFile);
  });
});

test("publishes a read-only share only after all declared files are saved", async () => {
  await withStorage(async (storage) => {
    const encryptedPayload = new Uint8Array(16).fill(10);
    const { shareId } = await storage.createShare(encryptedPayload, ["image-1"]);

    assert.equal(await storage.getShare(shareId), null);
    await assert.rejects(storage.publishShare(shareId), /missing.*image-1/i);

    await storage.putShareFile(shareId, "image-1", Uint8Array.from([1, 2, 3]));
    await storage.publishShare(shareId);

    assert.deepEqual(new Uint8Array(await storage.getShare(shareId)), encryptedPayload);
    assert.deepEqual(
      new Uint8Array(await storage.getShareFile(shareId, "image-1")),
      Uint8Array.from([1, 2, 3]),
    );
  });
});

test("publishes a staged share after the backend storage instance is recreated", async () => {
  await withStorage(async (storage, dataRoot) => {
    const encryptedPayload = new Uint8Array(16).fill(7);
    const { shareId } = await storage.createShare(encryptedPayload, ["image-1"]);
    await storage.putShareFile(shareId, "image-1", Uint8Array.from([9]));

    await createFileStorage(dataRoot).publishShare(shareId);

    assert.deepEqual(
      new Uint8Array(await storage.getShare(shareId)),
      encryptedPayload,
    );
  });
});

test("keeps path separators out of storage identifiers", async () => {
  await withStorage(async (storage) => {
    await assert.rejects(storage.getScene("../outside"), /invalid room id/i);
    await assert.rejects(storage.putRoomFile("room-1", "../outside", new Uint8Array()), /invalid file id/i);
  });
});

test("retains room scenes across backend storage instances", async () => {
  await withStorage(async (_storage, dataRoot) => {
    const scene = { sceneVersion: 3, iv: encryptedIv, ciphertext: encryptedBlock };
    await createFileStorage(dataRoot).saveScene("room-1", scene, 0);

    assert.deepEqual(await createFileStorage(dataRoot).getScene("room-1"), {
      formatVersion: 1,
      revision: 1,
      ...scene,
    });
  });
});

test("rejects invalid storage size limits", async () => {
  await assert.rejects(
    async () => createFileStorage("storage", { maxFileBytes: Number.POSITIVE_INFINITY }),
    /maxFileBytes must be a nonnegative safe integer/,
  );
});

test("refuses room storage directories that are symlinks", async (t) => {
  const dataRoot = await mkdtemp(join(tmpdir(), "excalidraw-symlink-test-"));
  const outside = await mkdtemp(join(tmpdir(), "excalidraw-outside-test-"));
  t.after(async () => {
    await rm(dataRoot, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  await symlink(outside, join(dataRoot, "rooms"), process.platform === "win32" ? "junction" : "dir");
  const storage = createFileStorage(dataRoot);
  await assert.rejects(
    storage.putRoomFile("room-1", "image-1", Uint8Array.from([1])),
    /Storage directories cannot be symlinks/,
  );
});

test("refuses share publication when its files directory is a symlink", async (t) => {
  const dataRoot = await mkdtemp(join(tmpdir(), "excalidraw-share-symlink-test-"));
  const outside = await mkdtemp(join(tmpdir(), "excalidraw-share-outside-test-"));
  t.after(async () => {
    await rm(dataRoot, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });
  const storage = createFileStorage(dataRoot);
  const { shareId } = await storage.createShare(new Uint8Array(16).fill(7), ["image-1"]);
  const shareFiles = join(dataRoot, "shares", shareId, "files");
  await mkdir(shareFiles);
  await writeFile(join(outside, "image-1.bin"), Uint8Array.from([9]));
  await rm(shareFiles, { recursive: true });
  await symlink(outside, shareFiles, process.platform === "win32" ? "junction" : "dir");

  await assert.rejects(storage.publishShare(shareId), /symlink/);
});
