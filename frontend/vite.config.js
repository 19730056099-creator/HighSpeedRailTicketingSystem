import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

/* 部署（2026-12-08 @运维）：前端接口基址已改为相对路径 /api（见 src/api/index.js）。
   本地 dev/preview 通过下面的 proxy 转到本机后端 8080；
   线上由 nginx 把 /api/ 反向代理到 127.0.0.1:8080（站点配置在服务器 /etc/nginx/sites-available/hsr）。 */
const proxy = {
  '/api': { target: 'http://localhost:8080', changeOrigin: true }
}

export default defineConfig({
  plugins: [vue()],
  base: './',
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy }
})
