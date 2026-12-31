import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The first browsers with light-dark(), which the day and night colours use.
  build: { cssTarget: ["chrome123", "firefox120", "safari17.5"] },
  server: {
    port: 5173,
    allowedHosts: true,
    proxy: {
      "/api": {
        target: "http://localhost:4020",
        changeOrigin: true,
        xfwd: true,
      },
      "/health": {
        target: "http://localhost:4020",
        changeOrigin: true,
        xfwd: true,
      },
    },
  },
});
