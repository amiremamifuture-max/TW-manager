import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: ".",
  // Fonts and icons live in web/public; without this Vite never copies them into dist/.
  publicDir: "web/public",
  server: {
    proxy: {
      "/api": "http://localhost:8000",
      "/telegram": "http://localhost:8000"
    }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true
  }
});
