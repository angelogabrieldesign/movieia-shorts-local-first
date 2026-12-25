// Monta o pacote da prévia: src/previa/index.tsx → previa/previa.js
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
await build({
  entryPoints: [path.join(raiz, "src", "previa", "index.tsx")],
  outfile: path.join(raiz, "previa", "previa.js"),
  bundle: true,
  format: "iife",
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});
console.log("prévia montada");
