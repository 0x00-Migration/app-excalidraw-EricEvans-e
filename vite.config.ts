import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigFromFile, mergeConfig, type ConfigEnv } from "vite";

const projectRoot = dirname(fileURLToPath(import.meta.url));
const upstreamAppRoot = resolve(
  projectRoot,
  ".cache",
  "upstream",
  "excalidraw",
  "excalidraw-app",
);
const upstreamConfigPath = resolve(upstreamAppRoot, "vite.config.mts");

export default async (configEnv: ConfigEnv) => {
  const upstreamConfig = await loadConfigFromFile(
    configEnv,
    upstreamConfigPath,
    upstreamAppRoot,
  );

  if (!upstreamConfig) {
    throw new Error(`Could not load the upstream Vite config at ${upstreamConfigPath}`);
  }

  const configWithoutChecker = {
    ...upstreamConfig.config,
    plugins: upstreamConfig.config.plugins.filter(
      (plugin) => plugin.name !== "vite-plugin-checker",
    ),
  };

  return mergeConfig(configWithoutChecker, {
    root: upstreamAppRoot,
    publicDir: resolve(upstreamAppRoot, "..", "public"),
    base: "/app/excalidraw/",
    envDir: projectRoot,
    build: {
      outDir: resolve(projectRoot, "dist"),
      emptyOutDir: true,
      rollupOptions: {
        external: /^acde:/,
      },
    },
  });
};
