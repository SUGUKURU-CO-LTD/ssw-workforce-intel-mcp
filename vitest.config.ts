import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    env: {
      LOG_LEVEL: "silent",
    },
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: [
        "src/index.ts",
        "src/logging/pino-logger.ts",
        "src/adapters/gcs-cache-store.ts",
        "src/adapters/exam-stats-fetcher.ts",
        "src/adapters/job-opening-stats-fetcher.ts",
        "src/adapters/moj-resident-stats-fetcher.ts",
        "src/adapters/production-stats-fetcher.ts",
        "src/adapters/support-org-registry-fetcher.ts",
        "src/adapters/wage-stats-fetcher.ts",
        "src/prompts/**",
        "src/resources/**",
        "src/ui/**",
      ],
      thresholds: {
        statements: 75,
        branches: 65,
        functions: 70,
        lines: 75,
      },
    },
  },
});
