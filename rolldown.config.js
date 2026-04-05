import { defineConfig } from "rolldown";

export default defineConfig({
  input: "src/cli.ts",
  output: {
    dir: "dist",
    format: "esm",
    entryFileNames: "[name].js",
  },
  external: ["qrcode-terminal", "yargs"],
  platform: "node",
});
