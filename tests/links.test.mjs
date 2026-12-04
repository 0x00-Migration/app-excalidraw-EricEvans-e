import assert from "node:assert/strict";
import test from "node:test";
import { parseDopameLink } from "../src/dopame/links.js";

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

test("rejects other schemes and malformed room or share data", () => {
  for (const value of [
    "https://example.com/room/room123#AAAAAAAAAAAAAAAAAAAAAA",
    "excalidraw://room/../escape#AAAAAAAAAAAAAAAAAAAAAA",
    "excalidraw://share/share123#bad",
    "excalidraw://unknown/share123#AAAAAAAAAAAAAAAAAAAAAA",
    "not a link",
  ]) {
    assert.equal(parseDopameLink(value), null, value);
  }
});
