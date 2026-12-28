import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { LocalVaultProofKind } from "@/src/sdk/localVaultProof";
import { previewProverCopy } from "./copy";

const assets = {
  // This bundle matches the official snarkjs@0.7.5 npm release.
  library: ["snarkjs.min.js", "3bf5b5123047ed9187baa7d4c11285019f09fbed88a28693984ed9dd0508466a"],
  wasm: ["memo-bls12381-16.wasm", "d62d13135db4723c3dfe4bec84c6ecc99eab44b6af8067879cca68cfd4f29db1"],
  zkey: ["memo-bls12381-16.zkey", "06caf11d8684bb789a273ae963fe93cc661fd1f8439c6b00f5d60a9274417cc3"],
  vkey: ["memo-bls12381-16.vkey.json", "48b5f0c1dd12e9983724a7628f8575d0d6bdd09aab2619199bd17ebffe2a3834"],
} as const;

async function readPinnedAsset(directory: string, [file, sha256]: readonly [string, string]) {
  const data = await readFile(join(directory, file));
  if (createHash("sha256").update(data).digest("hex") !== sha256) {
    throw new Error("Local prover asset hash mismatch");
  }
  return data;
}

function hashSource(source: string) {
  return `'sha256-${createHash("sha256").update(source).digest("base64")}'`;
}

const htmlCharacters: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (character) => htmlCharacters[character]);
}

function inlineJson(data: unknown) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function inlineScript(code: string) {
  const source = code.replace(/\r\n?/g, "\n").replace(/\n\/\/# sourceMappingURL=[^\n]*\s*$/, "");
  if (/<\/script/i.test(source)) throw new Error("Invalid inline prover script");
  return source;
}

const style = `
    :root {
      color-scheme: dark;
      --surface: #070808;
      --text: #ffffff;
      --secondary: #84888c;
      --line: #303236;
      --link: #d0ff00;
      --link-hover: #d9ff33;
      --link-pressed: #a6cc00;
      --link-disabled: #536600;
    }
    body { margin: 0; background: var(--surface); color: var(--text); font: 14px/1.5 system-ui, sans-serif; }
    main { box-sizing: border-box; padding: clamp(12px, 4vw, 24px); border: 1px solid var(--line); border-radius: 2px; }
    h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
    p { margin: 0 0 16px; color: var(--secondary); overflow-wrap: anywhere; }
    label { display: block; margin-bottom: 6px; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
    input { max-width: 100%; font: inherit; }
    input::file-selector-button, button {
      box-sizing: border-box; min-height: 42px; padding: 0 12px; border: 1px solid currentColor; border-radius: 2px;
      background: transparent; color: var(--link); font: 600 14px "JetBrains Mono", monospace;
      text-transform: uppercase; cursor: pointer;
    }
    input::file-selector-button { margin-right: 8px; }
    input:enabled::file-selector-button:hover, button:enabled:hover { color: var(--link-hover); }
    input:enabled::file-selector-button:active, button:enabled:active { color: var(--link-pressed); }
    input:disabled::file-selector-button, button:disabled { color: var(--link-disabled); cursor: default; }
    :focus-visible { outline: 2px solid var(--link); outline-offset: 3px; }
    #prover-status { margin: 12px 0 0; }
`;

export async function readLocalVaultProverDocument(
  directory: string,
  language: keyof typeof previewProverCopy,
  request: { kind: LocalVaultProofKind; requestId: string },
) {
  const copy = previewProverCopy[language];
  const [library, wasm, zkey, vkey, browser] = await Promise.all([
    readPinnedAsset(directory, assets.library),
    readPinnedAsset(directory, assets.wasm),
    readPinnedAsset(directory, assets.zkey),
    readPinnedAsset(directory, assets.vkey),
    readFile(join(process.cwd(), "src/preview-prover/browser.js"), "utf8"),
  ]);
  const libraryScript = inlineScript(library.toString("utf8"));
  const browserScript = inlineScript(browser);
  const publicAssets = inlineJson({
    wasm: wasm.toString("base64"),
    zkey: zkey.toString("base64"),
    vkey: JSON.parse(vkey.toString("utf8")),
  });
  const csp = [
    "default-src 'none'",
    "sandbox allow-scripts",
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "connect-src 'none'",
    "worker-src 'none'",
    `style-src ${hashSource(style)}`,
    `script-src ${hashSource(libraryScript)} ${hashSource(browserScript)} 'wasm-unsafe-eval'`,
  ].join("; ");

  const html = `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(copy.title)}</title>
<style>${style}</style>
</head>
<body>
<main>
<h1>${escapeHtml(copy.title)}</h1>
<p>${escapeHtml(copy.description)}</p>
<label for="test-vector">${escapeHtml(copy.file)}</label>
<div class="actions">
<input type="file" id="test-vector" accept=".json,application/json">
<button type="button" id="generate-proof" disabled>${escapeHtml(copy.generate)}</button>
</div>
<p role="status" id="prover-status">${escapeHtml(copy.ready)}</p>
</main>
<script id="prover-copy" type="application/json">${inlineJson(copy)}</script>
<script id="prover-request" type="application/json">${inlineJson(request)}</script>
<script id="prover-assets" type="application/json">${publicAssets}</script>
<script>${libraryScript}</script>
<script>${browserScript}</script>
</body>
</html>`;

  return { html, csp };
}
