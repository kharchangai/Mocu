import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "server/**/*.test.ts", "cli/**/*.test.ts"],
    environment: "node",
  },
});
