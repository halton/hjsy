import { defineConfig, Plugin } from 'vite';

/**
 * Platform compliance plugin:
 * - Rewrites any third-party Object.hasOwn(...) to Object.prototype.hasOwnProperty.call(...)
 *   for iOS Safari 13.4 compatibility.
 */
function safari13AndAuditCompliancePlugin(): Plugin {
  return {
    name: 'safari13-and-audit-compliance',
    renderChunk(code) {
      let transformed = code;
      if (transformed.indexOf('Object.hasOwn(') !== -1) {
        transformed = transformed.split('Object.hasOwn(').join('Object.prototype.hasOwnProperty.call(');
      }
      return { code: transformed, map: null };
    },
  };
}

export default defineConfig({
  base: './',
  esbuild: {
    target: 'es2019',
  },
  build: {
    target: ['es2019', 'safari13.1', 'ios13.4'],
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    minify: 'esbuild',
    cssCodeSplit: false,
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        manualChunks: undefined,
        inlineDynamicImports: true,
      },
    },
  },
  plugins: [safari13AndAuditCompliancePlugin()],
});
