import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { appOrigin, signerOrigin } from "./protocol.mjs";

async function serve(origin, script, files, heading, summary, button) {
  const url = new URL(origin);
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${heading}</title><main><h1>${heading}</h1><p>${summary}</p>
${script === "signer" ? "<pre></pre>" : ""}
<button type="button">${button}</button><p><output aria-live="polite"></output></p></main>
<script type="module" src="/${script}.mjs"></script>`;
  const routes = new Map([["/", ["text/html", html]]]);
  for (const file of files) routes.set(`/${file}.mjs`, ["text/javascript", await readFile(new URL(`${file}.mjs`, import.meta.url))]);
  const server = createServer((request, response) => {
    const headers = {
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "Cross-Origin-Opener-Policy": script === "signer" ? "unsafe-none" : "same-origin-allow-popups",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    };
    if (request.headers.host !== url.host) return response.writeHead(400, headers).end();
    if (request.method !== "GET") return response.writeHead(405, { ...headers, Allow: "GET" }).end();
    const route = routes.get(request.url);
    if (!route) return response.writeHead(404, headers).end();
    response.writeHead(200, { ...headers, "Content-Type": `${route[0]}; charset=utf-8` }).end(route[1]);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(url.port), "127.0.0.1", resolve);
  });
}

await Promise.all([
  serve(appOrigin, "example", ["example", "sdk", "protocol"], "Mini App signing preview",
    "Compare the test fingerprint across fresh sessions and devices. Use a disposable testnet wallet.", "Open signing window"),
  serve(signerOrigin, "signer", ["signer", "worker", "protocol"], "Flap local signing test",
    "Test only. Review the fixed message before approving in your wallet.", "Request wallet signature"),
]);
console.log(appOrigin);
