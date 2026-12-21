import { esc, arrow } from "../components/escape.mjs";
import { breadcrumb, ctaBand, textLink } from "../components/layout.mjs";
import { FAQS } from "../content/site.mjs";

export function faqPage() {
  return `
    <section class="section page-top faq-page" aria-labelledby="page-title">
      <div class="wrap">
        ${breadcrumb([{ label: "Home", href: "/" }, { label: "FAQs" }])}
        <div class="page-intro">
          <h1 id="page-title">Questions about Leadbase</h1>
          <p class="lead">Short answers about the product, the assistant, AI callbacks and how to see Leadbase with your own team.</p>
        </div>
        <div class="faq-list faq-list-full">
          ${FAQS.map(
            (f, i) => `
            <details class="faq-item">
              <summary><span>${esc(f.q)}</span><span class="faq-sign" aria-hidden="true"></span></summary>
              <div class="faq-answer">
                <p>${esc(f.a)}</p>
                ${
                  i === 4
                    ? `<p class="faq-actions">${textLink("/tour/", "Take the product tour")} ${textLink("/demo/", "Prepare a demo request")}</p>`
                    : ""
                }
              </div>
            </details>`,
          ).join("\n")}
        </div>
        <p class="section-link">${textLink("/demo/", "Request a demo")}</p>
      </div>
    </section>
    ${ctaBand()}`;
}
