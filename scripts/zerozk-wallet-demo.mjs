import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import archiver from "archiver";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = resolve(root, "examples/zerozk-wallet-demo");
const output = resolve(root, "dist/zerozk-wallet-demo");
const argument = process.argv[2];
if (process.argv.length > 3 || (argument !== undefined && argument !== "--pack")) {
  throw new Error("Usage: node scripts/zerozk-wallet-demo.mjs [--pack]");
}

const bundle = await build({
  absWorkingDir: root,
  entryPoints: {
    index: resolve(source, "index.ts"),
    isolated: resolve(source, "isolated.ts"),
    "derive.worker": resolve(source, "derive.worker.ts"),
  },
  outdir: output,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  define: { "process.env.NODE_ENV": '"production"' },
  write: false,
});

const additional = await Promise.all(
  ["serve.mjs", "style.css", "README.md"].map(async (name) => [name, await readFile(resolve(source, name))]),
);
const files = [
  ...bundle.outputFiles.map(({ path, contents }) => [basename(path), Buffer.from(contents)]),
  ...additional,
];

await mkdir(output, { recursive: true });
await Promise.all(files.map(([name, content]) => writeFile(resolve(output, name), content)));
if (argument === "--pack") {
  const zip = archiver("zip", { zlib: { level: 9 } });
  const path = resolve(root, "dist/zerozk-wallet-demo.zip");
  const written = pipeline(zip, createWriteStream(path));
  for (const [name, content] of files) zip.append(content, { name });
  await Promise.all([zip.finalize(), written]);
  console.log(path);
} else {
  await import(pathToFileURL(resolve(output, "serve.mjs")).href);
}
