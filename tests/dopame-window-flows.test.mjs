import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as prepare from "../scripts/prepare-excalidraw.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function createPatchedUpstream(t) {
  const cache = join(repo, ".cache");
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(join(cache, "window-flows-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const upstream = join(directory, "excalidraw");
  await prepare.archivePinnedSubmodule(repo, "upstream/excalidraw", upstream);
  await prepare.applyPatches(join(repo, "patches"), upstream);
  return upstream;
}

test("stops collaboration only after an in-page confirmation and successful save", async (t) => {
  const upstream = await createPatchedUpstream(t);
  const collab = await readFile(
    join(upstream, "excalidraw-app", "collab", "Collab.tsx"),
    "utf8",
  );

  assert.match(collab, /openConfirmModal/);
  assert.doesNotMatch(collab, /window\.confirm\(/);
  assert.match(collab, /stopCollaboration = async/);
  assert.match(collab, /saveBeforeClose = async/);
  assert.match(collab, /await this\.saveBeforeClose\(\)/);
  assert.match(collab, /if \(!saved\) return false/);
  assert.ok(collab.indexOf("if (!confirmed) return false") < collab.indexOf("const saved = await this.saveBeforeClose"));
  assert.ok(collab.indexOf("if (!saved) return false") < collab.indexOf("this.destroySocketClient();", collab.indexOf("stopCollaboration = async")));
  assert.match(collab, /await this\.portal\.queueFileUpload\.flush\(\)/);
  assert.match(collab, /await this\.fileManager\.saveFiles\(/);
  assert.match(collab, /path: "\/api\/socket\.io"/);
  assert.match(collab, /window\.location\.pathname \+ window\.location\.search \+ `#room=/);
});

test("mounts the link panel and waits for stop confirmation before navigation", async (t) => {
  const upstream = await createPatchedUpstream(t);
  const app = await readFile(join(upstream, "excalidraw-app", "App.tsx"), "utf8");
  const controls = await readFile(join(repo, "src", "dopame", "LinkControls.tsx"), "utf8");
  const shareDialog = await readFile(
    join(upstream, "excalidraw-app", "share", "ShareDialog.tsx"),
    "utf8",
  );

  assert.match(app, /LinkControls/);
  assert.match(app, /<LinkControls\s+open=\{isLinkDialogOpen\}/);
  assert.match(app, /onOpenLink=\{\(\) => setIsLinkDialogOpen\(true\)\}/);
  assert.match(app, /<Region area="top-right">\s*\{collabAPI && isCollabAvailable/);
  assert.doesNotMatch(app.slice(app.indexOf('<Region area="top-right">'), app.indexOf('</Region>', app.indexOf('<Region area="top-right">'))), /LinkControls/);
  assert.match(
    await readFile(join(upstream, "excalidraw-app", "components", "AppMainMenu.tsx"), "utf8"),
    /<MainMenu\.Item onSelect=\{props\.onOpenLink\}>/,
  );
  assert.match(controls, /if \(!open\) return null/);
  assert.match(controls, /<Dialog/);
  assert.match(controls, /await collabAPI\.stopCollaboration\(\)/);
  assert.match(controls, /id="dopame-collaboration-server"/);
  assert.match(controls, /使用此服务器/);
  assert.match(controls, /normalizeCollaborationServerUrl\(url\.origin\)/);
  assert.match(controls, /appWindow\.on\("beforeclose"/);
  assert.match(app, /viewModeEnabled=\{readOnlyShare \? true : undefined\}/);
  assert.match(shareDialog, /await collabAPI\.stopCollaboration\(\)/);
});
