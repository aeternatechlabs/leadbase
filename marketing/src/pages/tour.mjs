import { esc, arrow } from "../components/escape.mjs";
import { breadcrumb } from "../components/layout.mjs";
import { tourScene } from "../components/exhibits.mjs";
import { TOUR_STEPS } from "../content/site.mjs";

export function tourPage() {
  return `
    <section class="section page-top tour-page" aria-labelledby="tour-title">
      <div class="wrap">
        ${breadcrumb([{ label: "Home", href: "/" }, { label: "Product tour" }])}
        <div class="page-intro">
          <h1 id="tour-title">Follow one enquiry through Leadbase.</h1>
          <p class="lead">Kavya Rao asks for a call after 4 pm. Follow the request from the first reply to the next step, one scene at a time.</p>
        </div>
        <div class="tour-shell" data-tour>
          <ol class="tour-progress" role="list" data-tour-progress aria-label="Tour steps">
            ${TOUR_STEPS.map(
              (s) => `
              <li>
                <a href="#step-${s.n}" data-tour-go="${s.n}"${s.n === 1 ? ' aria-current="step"' : ""}>
                  <span class="tour-num">${s.n}</span>
                  <span class="tour-label">${esc(s.label)}</span>
                  <span class="tour-time">${esc(s.time)}</span>
                </a>
              </li>`,
            ).join("\n")}
          </ol>
          <div class="tour-main">
            <div class="tour-controls">
              <button type="button" class="btn btn-secondary btn-small" data-tour-prev disabled>${arrow} Previous</button>
              <p class="tour-counter" aria-hidden="true" data-tour-counter>Step 1 of 5</p>
              <button type="button" class="btn btn-primary btn-small" data-tour-next>Next ${arrow}</button>
              <a class="btn btn-primary btn-small" href="/demo/" data-tour-demo hidden>Request a demo</a>
              <button type="button" class="text-link tour-replay" data-tour-replay hidden>Replay</button>
            </div>
            <div class="sr-only" aria-live="polite" data-tour-live></div>
            <div class="tour-scenes">
              ${TOUR_STEPS.map(
                (s) => `
                <section class="tour-scene" id="step-${s.n}" data-tour-scene="${s.n}" aria-labelledby="step-title-${s.n}">
                  <p class="scene-meta"><span class="scene-position">Step ${s.n} of 5 · </span>${esc(s.label)} · <span class="tnum">${esc(s.time)}</span></p>
                  <h2 class="scene-title" id="step-title-${s.n}">${esc(s.title)}</h2>
                  ${tourScene(s.n)}
                  <p class="scene-proves"><span class="proves-k">What it shows</span> ${esc(s.proves)}</p>
                </section>`,
              ).join("\n")}
            </div>
          </div>
        </div>
        <p class="caption tour-note">Sample data. This tour uses fictional records. It makes no calls or messages.</p>
      </div>
    </section>`;
}
