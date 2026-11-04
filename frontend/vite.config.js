import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const proxy = Object.fromEntries(['/api', '/socket.io', '/preview', '/artifacts'].map(prefix => [
  prefix,
  { target: 'http://127.0.0.1:5001', changeOrigin: true, ...(prefix === '/socket.io' ? { ws: true } : {}) },
]))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: '/ci/',
  // Bind the development and preview servers to the local machine.
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  preview: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
})
