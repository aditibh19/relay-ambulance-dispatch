import { defineConfig } from "vite";
export default defineConfig({
  server: {
    proxy: {
      "/api": { target: "http://127.0.0.1:4000" },
      "/socket.io": { target: "ws://127.0.0.1:4000", ws: true },
    },
  },
});
