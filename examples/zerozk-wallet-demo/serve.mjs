import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const securityHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "worker-src 'self'",
    "connect-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; "),
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

const html = (script) => `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex,nofollow">
    <title>Flap 0zk Wallet Demo</title>
    <link rel="stylesheet" href="/style.css">
    <script type="module" src="/${script}"></script>
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>`;

const [index, isolated, worker, style] = await Promise.all(
  ["index.js", "isolated.js", "derive.worker.js", "style.css"].map(
    (file) => readFile(new URL(file, import.meta.url)),
  ),
);

function serve({ host, port, script, files, openerPolicy }) {
  const headers = { ...securityHeaders, "Cross-Origin-Opener-Policy": openerPolicy };
  const routes = new Map([
    ["/", ["text/html; charset=utf-8", html(script)]],
    ["/style.css", ["text/css; charset=utf-8", style]],
    ...files.map(([name, body]) => [`/${name}`, ["text/javascript; charset=utf-8", body]]),
  ]);
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      if (request.headers.host !== host || !request.url?.startsWith("/")) {
        response.writeHead(400, headers).end();
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { ...headers, Allow: "GET, HEAD" }).end();
        return;
      }
      const path = request.url.split("?", 1)[0];
      const route = routes.get(path);
      if (!route) {
        response.writeHead(404, headers).end();
        return;
      }
      const [contentType, body] = route;
      response.writeHead(200, { ...headers, "Content-Type": contentType });
      response.end(request.method === "HEAD" ? undefined : body);
    });
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}

// Separate loopback hostnames isolate cookies, storage, DOM, and service workers.
// The opener is kept only so the popup can return the public result.
await Promise.all([
  serve({
    host: "127.0.0.1:32218", port: 32218, script: "index.js",
    files: [["index.js", index]], openerPolicy: "same-origin-allow-popups",
  }),
  serve({
    host: "localhost:32219", port: 32219, script: "isolated.js",
    files: [["isolated.js", isolated], ["derive.worker.js", worker]], openerPolicy: "unsafe-none",
  }),
]);
console.log("0zk wallet demo: http://127.0.0.1:32218");
