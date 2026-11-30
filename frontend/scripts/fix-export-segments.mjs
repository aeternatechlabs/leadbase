// Works around vercel/next.js#85374: on Windows, `next build` with `output: "export"` writes the
// router's segment prefetch files into folders (`home/__next.!KGFwcCk/home/__PAGE__.txt`) because
// the segment path keeps Windows backslashes, while the browser asks for one flat file
// (`home/__next.!KGFwcCk.home.__PAGE__.txt`) and gets a 404. This moves each file to the name the
// browser requests. On Linux and macOS the files are already flat, so it changes nothing.
import { readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const out = fileURLToPath(new URL("../out/", import.meta.url));

async function filesUnder(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(full)));
    else found.push(full);
  }
  return found;
}

async function fix(dir) {
  let moved = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (!entry.name.startsWith("__next.")) {
      moved += await fix(full);
      continue;
    }
    for (const file of await filesUnder(full)) {
      const rest = path.relative(full, file).split(path.sep).join(".");
      await rename(file, path.join(dir, `${entry.name}.${rest}`));
      moved += 1;
    }
    await rm(full, { recursive: true });
  }
  return moved;
}

await stat(out);
const moved = await fix(out);
if (moved) console.log(`fix-export-segments: moved ${moved} prefetch files to their flat names`);
