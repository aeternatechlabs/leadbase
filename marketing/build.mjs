#!/usr/bin/env node
// Deterministic static build for the Leadbase marketing site.
// Usage:
//   node marketing/build.mjs              local preview (noindex, honest demo fallback)
//   node marketing/build.mjs --release    release build; refuses missing approvals
//   node marketing/build.mjs --out <dir>  write to another folder (used by QA)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROUTES,
  CONFIRM_ROUTE,
  readConfig,
  validateRelease,
  demoMode,
} from "./src/content/site.mjs";
import { document, errorDocument } from "./src/components/layout.mjs";
import { homePage } from "./src/pages/home.mjs";
import { productPage } from "./src/pages/product.mjs";
import { featurePages } from "./src/pages/features.mjs";
import { rolePages } from "./src/pages/roles.mjs";
import { tourPage } from "./src/pages/tour.mjs";
import { controlsPage } from "./src/pages/controls.mjs";
import { faqPage } from "./src/pages/faq.mjs";
import { demoPage, confirmPage } from "./src/pages/demo.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const outArg = args.indexOf("--out");
const dist = outArg >= 0 ? path.resolve(process.cwd(), args[outArg + 1]) : path.join(here, "dist");

const envConfig = readConfig(process.env);
const releaseFlag = args.includes("--release");
const config = {
  ...envConfig,
  release: releaseFlag || envConfig.release,
  year: 2026,
};
if (envConfig.release && !releaseFlag) {
  throw new Error("Use `node marketing/build.mjs --release` to build in release mode.");
}

if (config.release) {
  const gaps = validateRelease(config);
  const fontFile = path.join(here, "assets", "fonts", "inter-latin-var.woff2");
  const fontLicence = path.join(here, "assets", "fonts", "OFL.txt");
  if (!fs.existsSync(fontFile) || !fs.existsSync(fontLicence)) {
    gaps.push(
      "Licensed Inter WOFF2 and licence: add assets/fonts/inter-latin-var.woff2 and OFL.txt.",
    );
  }
  if (gaps.length) {
    console.error("Release build stopped. Fix these launch inputs first:");
    for (const gap of gaps) console.error(` - ${gap}`);
    process.exit(1);
  }
}

// Content routes are fixed at 19 (Home, Tour, Demo and 16 inner routes).
if (ROUTES.length !== 19) throw new Error(`Expected 19 content routes, found ${ROUTES.length}`);

const mode = demoMode(config);
const pages = {
  home: homePage,
  product: productPage,
  tour: tourPage,
  controls: controlsPage,
  faq: faqPage,
  demo: () => demoPage({ config, mode }),
};

const featureRenderers = featurePages();
const roleRenderers = rolePages();

function renderRoute(route) {
  if (route.kind === "feature") return featureRenderers[route.slug]();
  if (route.kind === "role") return roleRenderers[route.slug]();
  const fn = pages[route.kind];
  if (!fn) throw new Error(`No page renderer for ${route.path}`);
  return fn();
}

// Clean output folder.
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

function writeFile(rel, content) {
  const target = path.join(dist, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

// Copy static assets.
const assetsSource = path.join(here, "assets");
function copyDir(from, toRel) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const f = path.join(from, entry.name);
    const rel = path.posix.join(toRel, entry.name);
    if (entry.isDirectory()) copyDir(f, rel);
    else writeFile(rel, fs.readFileSync(f));
  }
}
copyDir(assetsSource, "assets");
// The dashboard and sign-in page use this same wordmark.
const logo = "aeterna-leadbase-logo-fit.png";
writeFile(`assets/${logo}`, fs.readFileSync(path.join(here, "../frontend/public/brand", logo)));
writeFile("assets/site.css", fs.readFileSync(path.join(here, "styles", "site.css")));
writeFile("assets/site.js", fs.readFileSync(path.join(here, "scripts", "site.js")));

// Render each content route to <path>/index.html.
for (const route of ROUTES) {
  const body = renderRoute(route);
  const html = document({ route, config, body });
  const rel =
    route.path === "/" ? "index.html" : `${route.path.replace(/^\/|\/$/g, "")}/index.html`;
  writeFile(rel, html);
}

// Neutral confirmation route exists only when a real submission endpoint is configured.
if (mode === "endpoint") {
  writeFile(
    `${CONFIRM_ROUTE.path.replace(/^\/|\/$/g, "")}/index.html`,
    document({ route: CONFIRM_ROUTE, config: { ...config, release: false }, body: confirmPage() }),
  );
}

writeFile("404.html", errorDocument({ config }));

// Release-only crawl files and social card.
if (config.release) {
  const origin = config.origin.replace(/\/$/, "");
  const publicPaths = ROUTES.map((r) => r.path);
  const urls = publicPaths.map((p) => `  <url><loc>${origin}${p}</loc></url>`).join("\n");
  writeFile(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  );
  writeFile("robots.txt", `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
}

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(f);
    else files.push(path.relative(dist, f).split(path.sep).join("/"));
  }
})(dist);

console.log(
  `Built ${ROUTES.length} content routes + 404${mode === "endpoint" ? " + confirmation" : ""} in ${path.relative(process.cwd(), dist) || dist} (${config.release ? "release" : "local preview, noindex"}, demo mode: ${mode}).`,
);
