import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode }) => {
  const probes = mode === 'probes'

  return {
    plugins: [vue()],
    publicDir: probes ? false : 'public',
    server: {
      host: '127.0.0.1',
      port: 1420,
      strictPort: true,
      watch: { ignored: ['**/src-tauri/**'] },
    },
    build: {
      target: 'es2022',
      ...(probes && {
        outDir: '.tmp/probes',
        rollupOptions: {
          input: ['tests/probes/render-probe.html', 'tests/probes/security-probe.html'],
        },
      }),
    },
  }
})
