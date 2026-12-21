// Serves the static CRM build (frontend/out) on :3000 for Playwright, the way Cloudflare
// Workers static assets will: directory index.html files and /path → /path/ redirects.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../frontend/out/", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function resolveFile(pathname) {
  let file = path.join(root, path.normalize(decodeURIComponent(pathname)));
  if (!file.startsWith(root)) return null;
  try {
    if (statSync(file).isDirectory()) file = path.join(file, "index.html");
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (!path.extname(url.pathname) && !url.pathname.endsWith("/")) {
    res.writeHead(308, { location: `${url.pathname}/${url.search}` }).end();
    return;
  }
  const file = resolveFile(url.pathname);
  const target = file ?? path.join(root, "404.html");
  res.writeHead(file ? 200 : 404, {
    "content-type": types[path.extname(target)] ?? "application/octet-stream",
  });
  createReadStream(target).pipe(res);
}).listen(process.env.LB_ISOLATED ? 3308 : 3000, () => {
  console.log("static CRM on :3000");
});
