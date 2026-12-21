#!/usr/bin/env node
// Loopback preview server for marketing/dist. Serves only generated files,
// with clean paths, real 404 status and safe path handling.
// Usage: node marketing/serve.mjs [--port 4173] [--dir <dist>]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const PORT = Number(argValue("--port", "4173"));
const HOST = "127.0.0.1";
const ROOT = path.resolve(
  process.cwd(),
  argValue("--dir", process.env.MARKETING_DIST || path.join(here, "dist")),
);

if (!fs.existsSync(path.join(ROOT, "index.html"))) {
  console.error(`No build found in ${ROOT}. Run "node marketing/build.mjs" first.`);
  process.exit(1);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

function resolveSafe(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;
  const normalized = path.posix.normalize(decoded);
  const target = path.resolve(ROOT, `.${normalized}`);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return null;
  return { decoded, target };
}

function send(res, status, file, extraHeaders = {}) {
  const stat = fs.statSync(file);
  res.writeHead(status, {
    "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  fs.createReadStream(file).pipe(res);
}

function notFound(res) {
  send(res, 404, path.join(ROOT, "404.html"));
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
    res.end("Method Not Allowed");
    return;
  }
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);
  if (url.pathname.includes("..")) {
    notFound(res);
    return;
  }
  const resolved = resolveSafe(url.pathname);
  if (!resolved) {
    notFound(res);
    return;
  }
  const { decoded, target } = resolved;

  // Directory paths and clean paths.
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    const index = path.join(target, "index.html");
    if (!decoded.endsWith("/")) {
      res.writeHead(301, { Location: `${decoded}/${url.search}` });
      res.end();
      return;
    }
    if (fs.existsSync(index)) {
      send(res, 200, index);
      return;
    }
    notFound(res);
    return;
  }

  if (fs.existsSync(target) && fs.statSync(target).isFile()) {
    send(res, 200, target);
    return;
  }

  // Directory without trailing slash: /product -> /product/
  const asDir = path.join(target, "index.html");
  if (fs.existsSync(asDir)) {
    res.writeHead(301, { Location: `${decoded}/${url.search}` });
    res.end();
    return;
  }

  notFound(res);
});

server.listen(PORT, HOST, () => {
  console.log(`Leadbase marketing preview: http://${HOST}:${PORT}/`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
