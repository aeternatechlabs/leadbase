import { chromium } from "@playwright/test";
import { ROUTES } from "../src/content/site.mjs";
const b = await chromium.launch();
const p = await b.newPage();
const routes = [...ROUTES.map((r) => r.path), "/404.html"];
for (const [w, h] of [
  [390, 844],
  [320, 700],
  [768, 1024],
  [1440, 900],
]) {
  await p.setViewportSize({ width: w, height: h });
  for (const route of routes) {
    await p.goto("http://127.0.0.1:4173" + route, { waitUntil: "networkidle" });
    const res = await p.evaluate(() => {
      const over = document.documentElement.scrollWidth - window.innerWidth;
      const bad = [];
      if (over > 1) {
        for (const el of document.querySelectorAll("body *")) {
          const r = el.getBoundingClientRect();
          if (r.right > window.innerWidth + 1 || r.left < -1) {
            const style = getComputedStyle(el);
            if (
              style.position === "fixed" ||
              style.visibility === "hidden" ||
              style.display === "none"
            )
              continue;
            bad.push(
              `${el.tagName.toLowerCase()}.${(el.className || "").toString().split(" ")[0]} right=${Math.round(r.right)} left=${Math.round(r.left)} w=${Math.round(r.width)} text=${(el.textContent || "").trim().slice(0, 30)}`,
            );
          }
        }
      }
      return { over, bad };
    });
    if (res.over > 1)
      console.log(`${route} @${w}: overflow ${res.over}\n  ` + res.bad.slice(0, 8).join("\n  "));
  }
}
await b.close();
