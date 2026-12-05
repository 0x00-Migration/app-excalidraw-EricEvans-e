import { execFile as execFileCallback, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const execFile = promisify(execFileCallback);
const SCRIPT_PATH = fileURLToPath(import.meta.url);
const PROJECT_ROOT = resolve(dirname(SCRIPT_PATH), "..");
const PNPM_VERSION = "11.28.12";

export const PINNED_UPSTREAMS = Object.freeze({
  "upstream/excalidraw": "6515c7d22aae3a65a3d2906e35896a0e7ad61672",
  "upstream/excalidraw-room": "03ff435860b508d7cd9e005cfc90f7977ae2a593",
});

export function pnpmInvocation(actualVersion) {
  if (actualVersion === PNPM_VERSION) {
    return { command: "pnpm", args: [] };
  }
  return {
    command: "npm",
    args: ["exec", "--yes", "--package", `pnpm@${PNPM_VERSION}`, "--", "pnpm"],
  };
}

export function gitEnvironmentForArchive(archiveDirectory, environment = process.env) {
  return {
    ...environment,
    GIT_CEILING_DIRECTORIES: [dirname(archiveDirectory), environment.GIT_CEILING_DIRECTORIES]
      .filter(Boolean)
      .join(delimiter),
  };
}

async function gitHead(submodulePath) {
  const { stdout } = await execFile("git", ["-C", submodulePath, "rev-parse", "HEAD"], {
    encoding: "utf8",
    windowsHide: true,
  });
  return stdout.trim();
}

export async function verifyPinnedSubmodule(root, submodule, expectedSha = PINNED_UPSTREAMS[submodule]) {
  if (!expectedSha) {
    throw new Error(`Unknown pinned upstream: ${submodule}`);
  }

  const submodulePath = resolve(root, submodule);
  const actualSha = await gitHead(submodulePath);
  if (actualSha !== expectedSha) {
    throw new Error(`Expected ${submodule} at ${expectedSha}, found ${actualSha}`);
  }
  return actualSha;
}

export async function verifyPinnedSubmodules(root) {
  for (const submodule of Object.keys(PINNED_UPSTREAMS)) {
    await verifyPinnedSubmodule(root, submodule);
  }
}

function waitForProcess(child, command, args) {
  return new Promise((resolvePromise, rejectPromise) => {
    let spawnError;
    child.once("error", (error) => {
      spawnError = error;
    });
    child.once("close", (code, signal) => {
      if (spawnError) {
        rejectPromise(spawnError);
      } else if (code !== 0) {
        rejectPromise(new Error(`${command} ${args.join(" ")} exited with ${code ?? signal}`));
      } else {
        resolvePromise();
      }
    });
  });
}

export async function archivePinnedSubmodule(root, submodule, destination) {
  const expectedSha = PINNED_UPSTREAMS[submodule];
  if (!expectedSha) {
    throw new Error(`Unknown pinned upstream: ${submodule}`);
  }

  const submodulePath = resolve(root, submodule);
  await verifyPinnedSubmodule(root, submodule);
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });

  const archivePath = `${destination}.${randomUUID()}.tar`;
  try {
    const archiveArgs = [
      "-C",
      submodulePath,
      "archive",
      "--format=tar",
      `--output=${archivePath}`,
      expectedSha,
    ];
    await execFile("git", archiveArgs, {
      encoding: "utf8",
      windowsHide: true,
    });

    const extractArgs = ["-xf", archivePath, "-C", destination];
    const extract = spawn("tar", extractArgs, {
      stdio: "inherit",
      windowsHide: true,
    });
    await waitForProcess(extract, "tar", extractArgs);
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(archivePath, { force: true });
  }
}

export async function applyPatches(patchDirectory, targetDirectory) {
  let entries;
  try {
    entries = await readdir(patchDirectory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const patches = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".patch"))
    .map((entry) => entry.name)
    .sort();

  for (const patch of patches) {
    const contents = (await readFile(join(patchDirectory, patch), "utf8")).replace(/\r\n?/g, "\n");
    const args = ["apply", "--unidiff-zero", "--whitespace=nowarn", "-"];
    await new Promise((resolvePromise, rejectPromise) => {
      const child = spawn("git", args, {
        cwd: targetDirectory,
        env: gitEnvironmentForArchive(targetDirectory),
        stdio: ["pipe", "inherit", "inherit"],
        windowsHide: true,
      });
      child.once("error", rejectPromise);
      child.once("close", (code, signal) => {
        if (code === 0) {
          resolvePromise();
        } else {
          rejectPromise(new Error(`Could not apply ${patch} (git apply exited with ${code ?? signal})`));
        }
      });
      child.stdin.end(contents);
    });
  }

  return patches;
}

async function runPnpm(invocation, args, cwd) {
  const commandArgs = [...invocation.args, ...args];
  await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(invocation.command, commandArgs, {
      cwd,
      env: gitEnvironmentForArchive(cwd),
      stdio: "inherit",
      windowsHide: true,
      shell: process.platform === "win32",
    });
    child.once("error", rejectPromise);
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(new Error(`${invocation.command} ${commandArgs.join(" ")} exited with ${code ?? signal}`));
      }
    });
  });
}

async function installedPnpmVersion(cwd) {
  try {
    const { stdout } = await execFile("pnpm", ["--version"], {
      cwd,
      encoding: "utf8",
      env: gitEnvironmentForArchive(cwd),
      windowsHide: true,
      shell: process.platform === "win32",
    });
    return stdout.trim();
  } catch {
    return null;
  }
}

export async function prepareExcalidraw(root = PROJECT_ROOT) {
  await verifyPinnedSubmodules(root);

  const cacheRoot = join(root, ".cache", "upstream");
  const upstreamCopies = Object.keys(PINNED_UPSTREAMS).map((submodule) => ({
    submodule,
    destination: join(cacheRoot, submodule.split("/").at(-1)),
  }));
  for (const copy of upstreamCopies) {
    await archivePinnedSubmodule(root, copy.submodule, copy.destination);
  }

  const excalidrawRoot = upstreamCopies.find((copy) => copy.submodule === "upstream/excalidraw").destination;
  const appliedPatches = await applyPatches(join(root, "patches"), excalidrawRoot);
  const invocation = pnpmInvocation(await installedPnpmVersion(excalidrawRoot));
  const { stdout } = await execFile(invocation.command, [...invocation.args, "--version"], {
    cwd: excalidrawRoot,
    encoding: "utf8",
    env: gitEnvironmentForArchive(excalidrawRoot),
    windowsHide: true,
    shell: process.platform === "win32",
  });
  const actualPnpmVersion = stdout.trim();
  if (actualPnpmVersion !== PNPM_VERSION) {
    throw new Error(`Expected pnpm ${PNPM_VERSION}, found ${actualPnpmVersion}`);
  }

  await runPnpm(invocation, ["install", "--frozen-lockfile"], excalidrawRoot);
  await runPnpm(invocation, ["build:packages"], excalidrawRoot);

  console.log(`Prepared pinned Excalidraw sources with ${appliedPatches.length} patch(es).`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  prepareExcalidraw().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
