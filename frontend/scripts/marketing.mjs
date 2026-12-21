// Generate only the public files. Never run the marketing builder's clean step on public/.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { APP_SIGN_IN_URL, ROUTES, CONFIRM_ROUTE } from "../../marketing/src/content/site.mjs";

const dist = "build/marketing";
execFileSync(process.execPath, ["../marketing/build.mjs", "--out", dist], { stdio: "inherit" });
const api = new URL(process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000");
if (api.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(api.hostname)) {
  throw new Error("Leadbase API must use HTTPS outside local development");
}
cpSync(dist + "/assets", "public/assets", { recursive: true });
const paths = ROUTES.map((route) => route.path);
const confirmation = CONFIRM_ROUTE.path + "index.html";
if (existsSync(dist + confirmation)) paths.push(CONFIRM_ROUTE.path);
else if (existsSync("public" + confirmation)) unlinkSync("public" + confirmation);
for (const path of paths) {
  const html = readFileSync(dist + path + "index.html", "utf8")
    .replaceAll(APP_SIGN_IN_URL, "/login/?start=microsoft")
    .replace("</body>", '<script type="module" src="/assets/session.js"></script></body>');
  mkdirSync("public" + path, { recursive: true });
  writeFileSync("public" + path + "index.html", html);
}
writeFileSync("public/assets/routes.json", JSON.stringify(paths));
writeFileSync(
  "public/assets/session.js",
  readFileSync("scripts/session.js", "utf8").replace(
    '"__SESSION_URL__"',
    JSON.stringify(api.href.replace(/\/$/, "") + "/api/me"),
  ),
);
