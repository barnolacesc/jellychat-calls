import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";

function buildRuntimeNoticeBanner(): string {
  const reactLicensePath = path.resolve(__dirname, "../licenses/MIT-react-19.2.7.txt");
  const licenseBody = fs.readFileSync(reactLicensePath, "utf8").trim().replace(/\r\n/g, "\n");
  return [
    "/*!",
    " * JellyChat Web Runtime Bundle (GPL-3.0; see LICENSE, ATTRIBUTION.md, THIRD_PARTY_NOTICES.md)",
    " * Bundled third-party runtime libraries (react@19.2.7 including react/jsx-runtime, react-dom@19.2.7, scheduler@0.27.0):",
    " *",
    ...licenseBody.split("\n").map((line) => (line ? ` * ${line}` : " *")),
    " */"
  ].join("\n");
}

function runtimeNoticesPlugin(): Plugin {
  return {
    name: "jellychat-runtime-notices",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const entry = bundle["jellychat.js"];
      if (entry && entry.type === "chunk" && !entry.code.startsWith("/*!")) {
        entry.code = `${buildRuntimeNoticeBanner()}\n${entry.code}`;
      }
    }
  };
}

export default defineConfig({
  test: { include: ["src/tests/**/*.test.ts"] },
  plugins: [react(), runtimeNoticesPlugin()],
  define: {
    "process.env.NODE_ENV": JSON.stringify("production")
  },
  resolve: {
    conditions: ["production", "browser"]
  },
  build: {
    outDir: "../Jellyfin.Plugin.JellyChat/Web",
    emptyOutDir: false,
    cssCodeSplit: false,
    lib: {
      entry: path.resolve(__dirname, "src/main.tsx"),
      name: "JellyChat",
      formats: ["iife"],
      fileName: () => "jellychat.js",
      cssFileName: "jellychat"
    },
    rollupOptions: {
      output: {
        entryFileNames: "jellychat.js",
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith(".css")) {
            return "jellychat.css";
          }

          return "jellychat.[ext]";
        }
      }
    }
  }
});
