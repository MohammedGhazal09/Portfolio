import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { constants } from "zlib";
import compression from "vite-plugin-compression";
import { imagetools } from "vite-imagetools";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  base: "./",
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [
    react(),
    // Image optimization - supports WebP, AVIF conversion and lazy loading
    imagetools({
      // baked light: re-encoding would ruin it
      exclude: ['public/**/*', 'src/room/assets/**/*'],
      defaultDirectives: (url) => {
        if (url.searchParams.has('optimized')) {
          return new URLSearchParams({
            format: 'webp',
            quality: '80',
            w: '800;1200;1600',
          });
        }
        return new URLSearchParams();
      },
    }),
    // Gzip compression for production builds
    compression({
      algorithm: 'gzip',
      ext: '.gz',
    }),
    // Brotli compression for production builds (better compression ratio)
    compression({
      algorithm: 'brotliCompress',
      ext: '.br',
      filter: /\.(js|mjs|json|css|html|svg|glb|bin)$/i,
      // 11, the default, spends a minute on the models for another 1%
      compressionOptions: { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    // Target modern browsers for smaller bundle
    target: 'es2020',
    // Enable minification
    minify: 'esbuild',
    // Chunk splitting for better caching
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-ui': ['lucide-react', 'sonner', 'next-themes'],
          'vendor-radix': [
            '@radix-ui/react-toast',
            '@radix-ui/react-tooltip',
            '@radix-ui/react-slot',
            '@radix-ui/react-label',
          ],
          'vendor-motion': ['gsap', '@gsap/react', 'lenis'],
        },
      },
    },
  },
}));
