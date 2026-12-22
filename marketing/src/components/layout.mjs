import { esc, icon, arrow } from "./escape.mjs";
import { SITE, FEATURES, FEATURE_GROUPS, ROLES, APP_SIGN_IN_URL } from "../content/site.mjs";

const bySlug = new Map(FEATURES.map((f) => [f.slug, f]));

export function featureHref(slug) {
  return `/product/${slug}/`;
}

const featureIcons = {
  leads: "users",
  tasks: "tasks",
  sourcing: "search",
  performance: "chart",
  whatsapp: "message",
  "ai-receptionist": "headset",
  knowledge: "book",
  calling: "phone",
  "ai-calls": "mic",
};

export function featureLabel(f) {
  return `${icon(featureIcons[f.slug])}<span>${esc(f.name)}</span>`;
}

function productPanel() {
  const groups = FEATURE_GROUPS.map(
    (g) => `
      <div class="menu-col">
        <p class="menu-heading">${esc(g.name)}</p>
        <ul role="list" class="menu-list">
          ${g.slugs
            .map((slug) => {
              const f = bySlug.get(slug);
              return `<li><a href="${featureHref(f.slug)}">${featureLabel(f)}</a></li>`;
            })
            .join("\n")}
        </ul>
      </div>`,
  ).join("\n");
  return `
    <div class="panel panel-product" id="menu-product" hidden>
      <a class="menu-overview" href="/product/">Product overview ${arrow}</a>
      <div class="menu-groups">${groups}</div>
    </div>`;
}

function solutionsPanel() {
  return `
    <div class="panel" id="menu-solutions" hidden>
      <div class="panel-inner-narrow">
        <ul role="list" class="menu-list">
          ${ROLES.map(
            (r) => `<li><a href="/solutions/${r.slug}/"><span>${esc(r.name)}</span></a></li>`,
          ).join("\n")}
        </ul>
      </div>
    </div>`;
}

const wordmark =
  '<img src="/assets/aeterna-leadbase-logo-fit.png" width="176" height="44" alt="Aeterna Leadbase">';

function desktopHeader() {
  return `
    <header class="site-header" data-header>
      <div class="wrap header-row">
        <a class="brand" href="/" aria-label="Aeterna Leadbase home">
          ${wordmark}
        </a>
        <nav class="desk-nav" aria-label="Primary">
          <div class="nav-item">
            <button type="button" class="nav-link nav-trigger" aria-expanded="false" aria-controls="menu-product">
              Product ${icon("chevron-down", 16, "chev")}
            </button>
            ${productPanel()}
          </div>
          <div class="nav-item">
            <button type="button" class="nav-link nav-trigger" aria-expanded="false" aria-controls="menu-solutions">
              Solutions ${icon("chevron-down", 16, "chev")}
            </button>
            ${solutionsPanel()}
          </div>
          <a class="nav-link" href="/tour/">Product tour</a>
          <a class="nav-link" href="/faq/">FAQs</a>
        </nav>
        <div class="header-actions">
          <a class="signin" href="${APP_SIGN_IN_URL}">Sign in</a>
          <a class="btn btn-primary btn-header" href="/demo/">Request a demo</a>
          <a class="btn btn-primary btn-compact" href="/demo/">Demo</a>
          <a class="menu-fallback" href="#site-links">Menu</a>
          <button type="button" class="menu-toggle" aria-expanded="false" aria-controls="mobile-menu" aria-label="Open menu">
            ${icon("menu", 22)}
          </button>
        </div>
      </div>
    </header>`;
}

function mobileMenu() {
  const featureLinks = FEATURE_GROUPS.map(
    (g) => `
      <p class="menu-heading">${esc(g.name)}</p>
      <ul role="list" class="menu-list menu-list-mobile">
        ${g.slugs
          .map((slug) => {
            const f = bySlug.get(slug);
            return `<li><a href="${featureHref(f.slug)}">${featureLabel(f)}</a></li>`;
          })
          .join("\n")}
      </ul>`,
  ).join("\n");
  return `
    <div class="mobile-menu" id="mobile-menu" role="dialog" aria-modal="true" aria-label="Menu" hidden>
      <div class="mobile-menu-top">
        <span class="brand">
          ${wordmark}
        </span>
        <button type="button" class="menu-close" aria-label="Close menu">${icon("close", 22)}</button>
      </div>
      <nav class="mobile-nav" aria-label="Mobile">
        <p class="menu-heading">Product</p>
        <ul role="list" class="menu-list menu-list-mobile">
          <li><a href="/product/">Product overview</a></li>
        </ul>
        ${featureLinks}
        <p class="menu-heading">Solutions</p>
        <ul role="list" class="menu-list menu-list-mobile">
          ${ROLES.map((r) => `<li><a href="/solutions/${r.slug}/">${esc(r.name)}</a></li>`).join("\n")}
        </ul>
        <p class="menu-heading">Explore</p>
        <ul role="list" class="menu-list menu-list-mobile">
          <li><a href="/tour/">Product tour</a></li>
          <li><a href="/faq/">FAQs</a></li>
          <li><a href="/controls/">Controls</a></li>
        </ul>
      </nav>
      <div class="mobile-menu-foot">
        <a class="btn btn-primary" href="/demo/">Request a demo</a>
        <a class="signin" href="${APP_SIGN_IN_URL}">Sign in</a>
      </div>
    </div>`;
}

export function siteHeader() {
  return `${desktopHeader()}\n${mobileMenu()}`;
}

export function siteFooter({ year }) {
  const productLinks = [
    `<li><a href="/product/">Product overview</a></li>`,
    ...FEATURES.map((f) => `<li><a href="${featureHref(f.slug)}">${esc(f.name)}</a></li>`),
  ].join("\n");
  const roleLinks = ROLES.map(
    (r) => `<li><a href="/solutions/${r.slug}/">${esc(r.name)}</a></li>`,
  ).join("\n");
  const exploreLinks = [
    `<li><a href="/tour/">Product tour</a></li>`,
    `<li><a href="/faq/">Questions</a></li>`,
    `<li><a href="/controls/">Controls</a></li>`,
    `<li><a href="/demo/">Request a demo</a></li>`,
    `<li><a href="${APP_SIGN_IN_URL}">Sign in</a></li>`,
  ].join("\n");
  return `
    <footer class="site-footer" id="site-links" tabindex="-1">
      <div class="wrap">
        <div class="footer-grid">
          <div class="footer-brand">
            <a class="brand" href="/" aria-label="Aeterna Leadbase home">
              ${wordmark}
            </a>
            <p>${esc(SITE.tagline)}</p>
          </div>
          <div class="footer-col">
            <h2 class="footer-heading">Product</h2>
            <ul role="list">${productLinks}</ul>
          </div>
          <div class="footer-col">
            <h2 class="footer-heading">Teams</h2>
            <ul role="list">${roleLinks}</ul>
          </div>
          <div class="footer-col">
            <h2 class="footer-heading">Explore</h2>
            <ul role="list">${exploreLinks}</ul>
          </div>
        </div>
        <div class="footer-base">
          <p>© ${esc(year)} Aeterna Leadbase</p>
          <a class="text-link" href="#main">Back to top ${arrow}</a>
        </div>
      </div>
    </footer>`;
}

// Parallel paths trace the handoff into the inbox. The highlight runs once.
export function flowLines() {
  const paths = Array.from({ length: 16 }, (_, i) => {
    const d = `M-5 ${20 + 13 * i} C160 ${-6 + 21 * i} 230 ${280 - 9 * i} 610 ${308 + 5 * i}`;
    return `<path d="${d}"/>${i === 5 ? `<path class="flow-pulse" d="${d}" pathLength="100"/>` : ""}`;
  }).join("");
  return ["left", "right"]
    .map(
      (side) => `
    <svg class="flow-lines flow-${side}" viewBox="0 0 600 400" preserveAspectRatio="none" fill="none" stroke="currentColor" aria-hidden="true">${paths}</svg>`,
    )
    .join("");
}

export function ctaBand({ heading = "See Leadbase with your own sales process in mind." } = {}) {
  return `
    <section class="cta-band" aria-labelledby="cta-title">
      ${flowLines()}
      <div class="wrap cta-inner">
        <h2 id="cta-title">${esc(heading)}</h2>
        <a class="btn btn-primary" href="/demo/">Request a demo</a>
      </div>
    </section>`;
}

export function breadcrumb(items) {
  return `
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <ol>
        ${items
          .map((it, i) =>
            it.href
              ? `<li><a href="${it.href}">${esc(it.label)}</a></li>`
              : `<li><span aria-current="page">${esc(it.label)}</span></li>`,
          )
          .join("\n")}
      </ol>
    </nav>`;
}

export function textLink(href, label) {
  return `<a class="text-link" href="${href}">${esc(label)} ${arrow}</a>`;
}

export function document({ route, config, body }) {
  const { title, description, path } = route;
  const isRelease = config.release;
  const canonical = isRelease && config.origin ? `${config.origin.replace(/\/$/, "")}${path}` : "";
  const robots = isRelease ? "index,follow" : "noindex,nofollow";
  const social =
    isRelease && config.origin ? `${config.origin.replace(/\/$/, "")}/assets/social-card.png` : "";
  const meta = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<meta name="robots" content="${robots}">`,
    `<meta name="theme-color" content="#171C19">`,
    canonical ? `<link rel="canonical" href="${esc(canonical)}">` : "",
    social
      ? `<meta property="og:type" content="website"><meta property="og:site_name" content="Leadbase"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${esc(social)}"><meta name="twitter:card" content="summary_large_image">`
      : "",
    `<link rel="icon" href="/assets/aeterna-mark.png" type="image/png">`,
    `<link rel="preload" href="/assets/fonts/inter-latin-var.woff2" as="font" type="font/woff2" crossorigin>`,
    `<link rel="stylesheet" href="/assets/site.css">`,
  ]
    .filter(Boolean)
    .join("\n    ");

  return `<!doctype html>
<html lang="en-IN" class="no-js">
  <head>
    ${meta}
  </head>
  <body>
    <a class="skip-link" href="#main">Skip to content</a>
    ${siteHeader()}
    <main id="main" tabindex="-1">
${body}
    </main>
    ${siteFooter({ year: config.year })}
    <script type="module" src="/assets/site.js"></script>
  </body>
</html>
`;
}

export function errorDocument({ config }) {
  return document({
    route: {
      path: "/404.html",
      title: "Page not found | Leadbase CRM",
      description:
        "We couldn’t find that page. Return to the Leadbase home page or follow the product tour.",
    },
    config: { ...config, release: false },
    body: `
      <section class="section error-page">
        <div class="wrap narrow">
          <p class="error-code">404</p>
          <h1>We couldn’t find that page.</h1>
          <p class="lead">The address may have changed, or the link may be incomplete.</p>
          <div class="actions">
            <a class="btn btn-primary" href="/">Go to home</a>
            <a class="text-link" href="/tour/">Take the product tour ${arrow}</a>
          </div>
        </div>
      </section>`,
  });
}
