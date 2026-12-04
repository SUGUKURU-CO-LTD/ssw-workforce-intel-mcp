import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const rootDir = dirname(fileURLToPath(import.meta.url));

function isExternalLibraryImport(id: string): boolean {
  return (
    id === "lit" ||
    id.startsWith("lit/") ||
    id.startsWith("@lit/") ||
    id.startsWith("@lit-labs/") ||
    id === "@a2ui/lit" ||
    id.startsWith("@a2ui/") ||
    id === "@sugukuru/workforce-a2ui-core" ||
    id.startsWith("@sugukuru/") ||
    id === "zod" ||
    id.startsWith("zod/")
  );
}

export default defineConfig(({ mode }) => {
  const isStandalone = mode === "standalone";

  return {
    ...(isStandalone
      ? {
          define: {
            "process.env.NODE_ENV": JSON.stringify("production"),
          },
        }
      : {}),
    build: isStandalone
      ? {
          outDir: "dist",
          emptyOutDir: false,
          sourcemap: false,
          target: "es2022",
          minify: "esbuild",
          lib: {
            entry: resolve(rootDir, "src/index.ts"),
            name: "SugukuruWorkforceEmbed",
            formats: ["es"],
            fileName: () => "sugukuru-workforce-embed.standalone.js",
          },
          rollupOptions: {
            external: [],
            output: {
              inlineDynamicImports: true,
            },
          },
        }
      : {
          outDir: "dist",
          emptyOutDir: true,
          sourcemap: true,
          target: "es2022",
          minify: false,
          lib: {
            entry: resolve(rootDir, "src/index.ts"),
            formats: ["es"],
            fileName: () => "index.js",
          },
          rollupOptions: {
            external: isExternalLibraryImport,
          },
        },
    test: {
      environment: "happy-dom",
      include: ["test/**/*.test.ts"],
    },
  };
});
