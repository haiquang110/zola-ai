import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["../../tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
    env: {
      NODE_ENV: "test",
      LOG_LEVEL: "warn",
      MONGODB_URI: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/quang_zalo_ai_test",
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      JWT_SECRET: "test-secret-test-secret-test-secret-123456",
      GEMINI_API_KEY: "",
    },
  },
});
