import { defineConfig } from "vite";

/** Сборка MCP-сервера в один файл для Node: dist-mcp/btasks-mcp.mjs (кладётся в установщик как ресурс). */
export default defineConfig({
  build: {
    ssr: "mcp/server.ts",
    outDir: "dist-mcp",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: { output: { entryFileNames: "btasks-mcp.mjs", format: "es" } },
  },
  ssr: { noExternal: true, target: "node" },
});
