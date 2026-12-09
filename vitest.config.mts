import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // 测试产物只允许写到 test-output/（见 tests/helpers/test-dir.ts）
    coverage: { reportsDirectory: 'test-output/coverage' }
  }
})
