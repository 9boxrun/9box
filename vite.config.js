import { resolve } from "node:path";
import { defineConfig } from "vite";

const root = import.meta.dirname;

export default defineConfig({
  build: {
    target: "es2022",
    rollupOptions: {
      input: { main: resolve(root, "index.html"), app: resolve(root, "app/index.html"), docs: resolve(root, "docs/index.html") },
    },
  },
});
