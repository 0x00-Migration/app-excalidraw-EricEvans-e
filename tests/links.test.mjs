import assert from "node:assert/strict";
import test from "node:test";
import { formatDopameLink, parseDopameLink } from "../src/dopame/links.js";

test("parses room links and converts them to the upstream room hash", () => {
  assert.deepEqual(
    parseDopameLink("excalidraw://room/0123456789abcdef0123#AAAAAAAAAAAAAAAAAAAAAA"),
    {
      kind: "room",
      id: "0123456789abcdef0123",
      key: "AAAAAAAAAAAAAAAAAAAAAA",
      hash: "#room=0123456789abcdef0123,AAAAAAAAAAAAAAAAAAAAAA",
    },
  );
});

test("parses read-only share links and converts them to the upstream share hash", () => {
  assert.deepEqual(
    parseDopameLink("excalidraw://share/share123#AAAAAAAAAAAAAAAAAAAAAA"),
    {
      kind: "share",
      id: "share123",
      key: "AAAAAAAAAAAAAAAAAAAAAA",
      hash: "#json=share123,AAAAAAAAAAAAAAAAAAAAAA",
    },
  );
});

test("parses and formats remote room and share links", () => {
  const serverUrl = "https://collab.example.test:9443";
  const roomLink = formatDopameLink({
    kind: "room",
    id: "0123456789abcdef0123",
    key: "AAAAAAAAAAAAAAAAAAAAAA",
    serverUrl,
    appOrigin: "http://acde.local",
  });
  const shareLink = formatDopameLink({
    kind: "share",
    id: "share123",
    key: "BBBBBBBBBBBBBBBBBBBBBB",
    serverUrl,
    appOrigin: "http://acde.local",
  });

  assert.equal(
    roomLink,
    "excalidraw://room/0123456789abcdef0123?server=https%3A%2F%2Fcollab.example.test%3A9443#AAAAAAAAAAAAAAAAAAAAAA",
  );
  assert.deepEqual(parseDopameLink(roomLink), {
    kind: "room",
    id: "0123456789abcdef0123",
    key: "AAAAAAAAAAAAAAAAAAAAAA",
    serverUrl,
    hash: "#room=0123456789abcdef0123,AAAAAAAAAAAAAAAAAAAAAA",
  });
  assert.equal(
    shareLink,
    "excalidraw://share/share123?server=https%3A%2F%2Fcollab.example.test%3A9443#BBBBBBBBBBBBBBBBBBBBBB",
  );
  assert.deepEqual(parseDopameLink(shareLink), {
    kind: "share",
    id: "share123",
    key: "BBBBBBBBBBBBBBBBBBBBBB",
    serverUrl,
    hash: "#json=share123,BBBBBBBBBBBBBBBBBBBBBB",
  });
});

test("omits the server parameter when links use the app origin", () => {
  assert.equal(
    formatDopameLink({
      kind: "room",
      id: "0123456789abcdef0123",
      key: "AAAAAAAAAAAAAAAAAAAAAA",
      serverUrl: "http://acde.local/",
      appOrigin: "http://acde.local",
    }),
    "excalidraw://room/0123456789abcdef0123#AAAAAAAAAAAAAAAAAAAAAA",
  );
});

test("rejects other schemes and malformed room or share data", () => {
  for (const value of [
    "https://example.com/room/room123#AAAAAAAAAAAAAAAAAAAAAA",
    "excalidraw://room/../escape#AAAAAAAAAAAAAAAAAAAAAA",
    "excalidraw://share/share123#bad",
    "excalidraw://unknown/share123#AAAAAAAAAAAAAAAAAAAAAA",
    "excalidraw://room/room123?server=data%3Atext%2Fhtml%2Cbad#AAAAAAAAAAAAAAAAAAAAAA",
    "excalidraw://room/room123?server=https%3A%2F%2Fuser%3Apass%40collab.example#AAAAAAAAAAAAAAAAAAAAAA",
    "excalidraw://room/room123?server=https%3A%2F%2Fcollab.example%2Fpath#AAAAAAAAAAAAAAAAAAAAAA",
    "not a link",
  ]) {
    assert.equal(parseDopameLink(value), null, value);
  }
});
