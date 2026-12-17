import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Mise uses clean URLs (/mise/orange-shell). In production vercel.json rewrites
// them to /mise/index.html; this does the same for `vite` and `vite preview`.
const miseFallback = (): Plugin => {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    const path = (req.url ?? '').split('?')[0]!
    if (/^\/mise\/.+/.test(path) && !path.includes('.') && !path.startsWith('/mise/@')) req.url = '/mise/index.html'
    next()
  }
  return {
    name: 'mise-history-fallback',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  }
}

export default defineConfig({
  plugins: [vue(), miseFallback()],
  build: {
    rolldownOptions: {
      input: {
        main: page('./index.html'),
        shopper: page('./shopper/index.html'),
        dibs: page('./dibs/index.html'),
        bowlathon: page('./boxing-day-bowl-a-thon/index.html'),
        mise: page('./mise/index.html'),
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
