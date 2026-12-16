import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [react(), tailwindcss()],
    build: {
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (id.includes('highlight.js') || id.includes('lowlight')) {
                        return 'highlight';
                    }
                    if (id.includes('katex')) {
                        return 'katex';
                    }
                    if (id.includes('@tiptap') || id.includes('prosemirror')) {
                        return 'tiptap';
                    }
                }
            }
        }
    },
    server: {
        port: 5173,
        proxy: {
            '/api': {
                target: 'http://localhost:3000',
                changeOrigin: false
            }
        }
    }
});
