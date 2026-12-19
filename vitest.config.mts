import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Cấu hình test logic thuần. CHẠY HOÀN TOÀN TRÊN MÁY — không mạng, không Supabase, 0 egress.
// Chỉ gom các file *.test.ts trong src/. Không test giao diện/DB ở đây.
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false, // dùng import tường minh { describe, it, expect } cho rõ
  },
})
