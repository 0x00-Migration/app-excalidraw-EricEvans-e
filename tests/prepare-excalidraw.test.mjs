import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, lstat, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as prepare from "../scripts/prepare-excalidraw.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const expectedUpstreams = {
  "upstream/excalidraw": "6515c7d22aae3a65a3d2906e35896a0e7ad61672",
  "upstream/excalidraw-room": "03ff435860b508d7cd9e005cfc90f7977ae2a593",
};

test("pins both Excalidraw repositories to the requested commits", async () => {
  assert.deepEqual(prepare.PINNED_UPSTREAMS, expectedUpstreams);
  await prepare.verifyPinnedSubmodules(repo);
});

test("rejects a submodule checkout at a different commit", async () => {
  await assert.rejects(
    prepare.verifyPinnedSubmodule(repo, "upstream/excalidraw", "0".repeat(40)),
    /expected.*0{40}.*found 6515c7d22aae3a65a3d2906e35896a0e7ad61672/i,
  );
});

test("uses only the pinned pnpm version", () => {
  assert.deepEqual(prepare.pnpmInvocation("11.28.12"), {
    command: "pnpm",
    args: [],
  });
  assert.deepEqual(prepare.pnpmInvocation("11.25.0"), {
    command: "npm",
    args: ["exec", "--yes", "--package", "pnpm@11.28.12", "--", "pnpm"],
  });
});

test("archives the pinned source without copying its Git metadata", async (t) => {
  const destination = await mkdtemp(join(tmpdir(), "excalidraw-archive-test-"));
  t.after(() => rm(destination, { recursive: true, force: true }));
  const output = join(destination, "source");
  await prepare.archivePinnedSubmodule(repo, "upstream/excalidraw", output);
  const packageJson = await readFile(join(output, "package.json"), "utf8");
  assert.equal(packageJson.includes("excalidraw-monorepo"), true);
  await assert.rejects(lstat(join(output, ".git")), { code: "ENOENT" });
});

test("redirects Excalidraw AES-GCM calls to the Dopame adapter", async (t) => {
  await mkdir(join(repo, ".cache"), { recursive: true });
  const directory = await mkdtemp(join(repo, ".cache", "excalidraw-crypto-patch-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const upstream = join(directory, "excalidraw");

  await prepare.archivePinnedSubmodule(repo, "upstream/excalidraw", upstream);
  await prepare.applyPatches(join(repo, "patches"), upstream);

  const source = await readFile(
    join(upstream, "packages", "excalidraw", "data", "encryption.ts"),
    "utf8",
  );
  assert.match(source, /src\/crypto\/aes-gcm\.js/);
  assert.doesNotMatch(source, /window\.crypto\.subtle\.(?:generateKey|importKey|encrypt|decrypt)/);
});

test("loads built-in fonts from the Dopame application package", async (t) => {
  await mkdir(join(repo, ".cache"), { recursive: true });
  const directory = await mkdtemp(join(repo, ".cache", "bundled-fonts-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const upstream = join(directory, "excalidraw");

  await prepare.archivePinnedSubmodule(repo, "upstream/excalidraw", upstream);
  await prepare.applyPatches(join(repo, "patches"), upstream);

  const require = createRequire(import.meta.url);
  const { woff2BrowserPlugin } = require(
    join(upstream, "scripts", "woff2", "woff2-vite-plugins.js"),
  );
  const base = "/app/excalidraw/";
  const plugin = woff2BrowserPlugin();
  plugin.configResolved({ base, command: "build" });
  const fontDirectory = join(upstream, "packages", "excalidraw", "fonts");
  const stylesheet = await readFile(join(fontDirectory, "fonts.css"), "utf8");
  const css = plugin.transform(stylesheet, "/packages/excalidraw/fonts/fonts.css") ?? stylesheet;
  for (const weight of ["Regular", "Medium", "SemiBold", "Bold"]) {
    const file = `Assistant-${weight}.woff2`;
    assert.ok(css.includes(`url(../fonts/Assistant/${file})`), `Missing local ${file} reference`);
    await access(join(fontDirectory, "Assistant", file));
  }
  assert.doesNotMatch(css, /https?:\/\//);

  const html = plugin.transform("<!-- PLACEHOLDER:EXCALIDRAW_APP_FONTS -->", "/excalidraw-app/index.html");
  assert.ok(html.includes("window.EXCALIDRAW_ASSET_PATH = window.location.origin"),
    "Vite's font URLs already include the application path");
  const preloads = [...html.matchAll(/href="([^"]+\.woff2)"/g)].map((match) => match[1]);
  assert.equal(preloads.length, 4);
  for (const url of preloads) {
    assert.ok(url.startsWith(`${base}fonts/`), `Unexpected font preload ${url}`);
    await access(join(fontDirectory, url.slice(`${base}fonts/`.length)));
  }
});

test("keeps Git from discovering the checkout above an archive copy", async (t) => {
  const cacheDirectory = join(repo, ".cache");
  await mkdir(cacheDirectory, { recursive: true });
  const archiveDirectory = await mkdtemp(join(cacheDirectory, "git-boundary-test-"));
  t.after(() => rm(archiveDirectory, { recursive: true, force: true }));

  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: archiveDirectory,
    encoding: "utf8",
    env: prepare.gitEnvironmentForArchive(archiveDirectory),
  });
  assert.notEqual(result.status, 0);
});

test("preserves existing Git ceiling directories when isolating an archive", () => {
  const archiveDirectory = join(repo, ".cache", "upstream-copy");
  const existingCeiling = join(tmpdir(), "existing-git-ceiling");
  const environment = prepare.gitEnvironmentForArchive(archiveDirectory, {
    GIT_CEILING_DIRECTORIES: existingCeiling,
  });

  assert.equal(
    environment.GIT_CEILING_DIRECTORIES,
    [dirname(archiveDirectory), existingCeiling].join(delimiter),
  );
});

test("applies patch files in filename order", async (t) => {
  const directory = await mkdtemp(join(repo, ".cache", "excalidraw-patches-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const patchDirectory = join(directory, "patches");
  const targetDirectory = join(directory, "target");
  await mkdir(patchDirectory);
  await mkdir(targetDirectory);
  await writeFile(join(patchDirectory, "0002-second.patch"), "diff --git a/state.txt b/state.txt\n--- a/state.txt\n+++ b/state.txt\n@@ -1 +1 @@\n-first\n+second\n");
  await writeFile(join(patchDirectory, "0001-first.patch"), "diff --git a/state.txt b/state.txt\nnew file mode 100644\n--- /dev/null\n+++ b/state.txt\n@@ -0,0 +1 @@\n+first\n");
  await prepare.applyPatches(patchDirectory, targetDirectory);
  const result = await readFile(join(targetDirectory, "state.txt"), "utf8");
  assert.equal(result.replace(/\r\n?/g, "\n"), "second\n");
});

test("applies CRLF patch files to LF upstream checkouts", async (t) => {
  const directory = await mkdtemp(join(repo, ".cache", "crlf-patch-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const patchDirectory = join(directory, "patches");
  const targetDirectory = join(directory, "target");
  await mkdir(patchDirectory);
  await mkdir(targetDirectory);
  await writeFile(join(targetDirectory, "state.txt"), "first\n");
  await writeFile(
    join(patchDirectory, "0001-change.patch"),
    "diff --git a/state.txt b/state.txt\r\n--- a/state.txt\r\n+++ b/state.txt\r\n@@ -1 +1 @@\r\n-first\r\n+second\r\n",
  );

  await prepare.applyPatches(patchDirectory, targetDirectory);

  const result = await readFile(join(targetDirectory, "state.txt"), "utf8");
  assert.equal(result.replace(/\r\n?/g, "\n"), "second\n");
});

test("applies a zero-context patch to a pinned source copy", async (t) => {
  const directory = await mkdtemp(join(repo, ".cache", "zero-context-patch-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const patchDirectory = join(directory, "patches");
  const targetDirectory = join(directory, "target");
  await mkdir(patchDirectory);
  await mkdir(targetDirectory);
  await writeFile(join(targetDirectory, "state.txt"), "before\n");
  await writeFile(
    join(patchDirectory, "0001-change.patch"),
    "diff --git a/state.txt b/state.txt\n--- a/state.txt\n+++ b/state.txt\n@@ -1 +1 @@\n-before\n+after\n",
  );

  await prepare.applyPatches(patchDirectory, targetDirectory);

  const result = await readFile(join(targetDirectory, "state.txt"), "utf8");
  assert.equal(result.replace(/\r\n?/g, "\n"), "after\n");
});
