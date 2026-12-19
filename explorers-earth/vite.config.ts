import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { createRequire } from 'node:module'
import { resolveMusicDevelopmentProxyTarget } from './src/lib/musicDevelopmentTransport'
const require = createRequire(import.meta.url)

// Match the canonical API upstream used by the deployment proxy.
const canonicalApiProxy = { target: 'http://127.0.0.1:5000', changeOrigin: true }

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  let musicProxyTarget: string | undefined
  try {
    musicProxyTarget = resolveMusicDevelopmentProxyTarget(env.VITE_LOCAL_TUNES_API_URL, {
      enabled: mode === 'development' && env.MUSIC_DEV_PROXY_ENABLED === 'true',
      target: env.MUSIC_DEV_PROXY_TARGET,
    })
  } catch (error) {
    if (mode === 'development' && env.MUSIC_DEV_PROXY_ENABLED === 'true') {
      throw new Error('Local Music development proxy configuration is invalid.', { cause: error })
    }
    // A production build keeps the default HTTPS Music target validation isolated
    // from unrelated Vite routes. Explicit local mode above must fail fast.
    console.warn('Music development proxy disabled: invalid Music origin.')
  }
  return ({
  resolve: {
    // Shared schemas live outside this package's dependency ancestry. Bundle the
    // compatibility export from the frontend's declared Zod dependency.
    alias: [{ find: /^zod\/v3$/, replacement: require.resolve('zod/v3') }],
  },
  plugins: [
    react(),
  ],
   server: {
     proxy: {
       ...(musicProxyTarget ? { '/__localtunes': {
         target: musicProxyTarget,
         changeOrigin: true,
         ws: true,
         rewrite: (path) => path.replace(/^\/__localtunes/, ''),
         secure: true,
       } } : {}),
       '/api': canonicalApiProxy,
       '/graphql': canonicalApiProxy,
     },
   },
  });
})

