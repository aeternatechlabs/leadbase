import { esc, arrow } from "../components/escape.mjs";
import { ctaBand, flowLines, textLink } from "../components/layout.mjs";
import {
  heroExhibit,
  voiceIllustration,
  homeStepPanels,
  handoffExchange,
  snapshotTable,
} from "../components/exhibits.mjs";
import { FAQS, ROLES } from "../content/site.mjs";

function faqItem(item, i) {
  return `
    <details class="faq-item">
      <summary><span>${esc(item.q)}</span><span class="faq-sign" aria-hidden="true"></span></summary>
      <div class="faq-answer"><p>${esc(item.a)}</p></div>
    </details>`;
}

export function faqList(items) {
  return `<div class="faq-list">${items.map(faqItem).join("\n")}</div>`;
}

const PROGRESSION = [
  {
    name: "Search",
    evidence: "“Print shops in Bengaluru”",
    sub: "Saved search · chosen line",
    caption: "Pick search terms and an area. Results stay separate from contacts.",
  },
  {
    name: "Needs review",
    evidence: "Kraft & Fold Studio",
    sub: "Printing · Bengaluru · no website found",
    caption: "Missing details keep a record out of the pool until someone checks it.",
  },
  {
    name: "Ready",
    evidence: "Elm Stationery · Printing",
    sub: "Bengaluru · website on file",
    caption: "A reviewed business becomes a prospect your team can work.",
  },
  {
    name: "Assign",
    evidence: "Owner: Asha Roy",
    sub: "Lead generation · eligible line",
    caption: "An eligible owner is chosen. Calling still has its own checks.",
  },
];

export function homePage() {
  return `
    <section class="hero" aria-labelledby="hero-title">
      <div class="wrap hero-copy">
        <h1 id="hero-title">Every lead has<br>\n<span class="teal">a next step.</span></h1>
        <p class="hero-lead">Leadbase CRM brings WhatsApp conversations, calls and follow-ups together so your team knows who acts next.</p>
        <div class="actions hero-actions">
          <a class="btn btn-primary" href="/demo/">Request a demo</a>
          <a class="text-link" href="/tour/">Take the product tour ${arrow}</a>
        </div>
      </div>
      <div class="hero-band">
        ${flowLines()}
        <div class="wrap">
          ${heroExhibit()}
        </div>
      </div>
    </section>

    <section class="section whos" aria-labelledby="whos-title">
      <div class="wrap">
        <div class="whos-grid">
          <div class="whos-copy">
            <h2 id="whos-title">Who’s calling Kavya back?</h2>
            <p>A customer asks for a call. See how the request moves from the inbox to the person responsible.</p>
          </div>
          <div class="whos-steps">
            ${homeStepPanels()}
          </div>
        </div>
        <p class="section-link">${textLink("/tour/", "Follow the full conversation")}</p>
      </div>
    </section>

    <section class="section section-soft" aria-labelledby="handoff-title">
      <div class="wrap">
        <div class="handoff-head">
          <h2 id="handoff-title">Let a person pick up where AI left off.</h2>
          <p>The assistant uses approved answers. When a customer needs a person, the team can read the exchange and take over.</p>
        </div>
        <div class="handoff-grid">
          ${handoffExchange()}
        </div>
        <p class="section-link">${textLink("/product/whatsapp/", "See the WhatsApp inbox")}</p>
      </div>
    </section>

    <section class="section callback" aria-labelledby="callback-title">
      <div class="wrap feature-hero-split">
        <div>
          <h2 id="callback-title">They asked for a call. Keep the appointment.</h2>
          <p class="lead">See the requested time and the customer record together. Your team can handle the call, or use an AI callback where it’s enabled and permitted.</p>
          <div class="actions section-link">
            ${textLink("/product/calling/", "Explore calling")}
            ${textLink("/product/ai-calls/", "How AI callbacks work")}
          </div>
        </div>
        ${voiceIllustration()}
      </div>
    </section>

    <section class="section leads-section" aria-labelledby="leads-title">
      <div class="wrap">
        <div class="split-head">
          <h2 id="leads-title">See the next action beside each lead.</h2>
          <p>Review the owner, stage and next task before opening the full history.</p>
        </div>
        <div class="table-block">
          ${snapshotTable()}
          <p class="caption">Sample data · Lead list at 2:12 pm</p>
        </div>
        <ul class="inline-links" role="list">
          <li>${textLink("/product/leads/", "Lead management")}</li>
          <li>${textLink("/product/tasks/", "Tasks and follow-ups")}</li>
          <li>${textLink("/product/performance/", "Team performance")}</li>
        </ul>
      </div>
    </section>

    <section class="section section-warm" aria-labelledby="sourcing-title">
      <div class="wrap">
        <div class="split-head">
          <h2 id="sourcing-title">Review prospects before assigning them.</h2>
          <p>Check the business details, resolve missing information and choose the right owner. Assignment alone doesn’t give permission to call.</p>
        </div>
        <ol class="progression" role="list">
          ${PROGRESSION.map(
            (p, i) => `
            <li class="prog-step">
              <p class="prog-count">Step ${i + 1}</p>
              <h3 class="prog-name">${esc(p.name)}</h3>
              <div class="prog-evidence">
                <p class="prog-main">${esc(p.evidence)}</p>
                <p class="prog-sub">${esc(p.sub)}</p>
              </div>
              <p class="prog-caption">${esc(p.caption)}</p>
            </li>`,
          ).join("\n")}
        </ol>
        <p class="section-link">${textLink("/product/sourcing/", "Explore lead sourcing")}</p>
        <nav class="role-index" aria-label="Leadbase by team">
          <ul role="list">
            ${ROLES.map(
              (r) =>
                `<li><a href="/solutions/${r.slug}/"><span>${esc(r.name)}</span>${arrow}</a></li>`,
            ).join("\n")}
          </ul>
        </nav>
      </div>
    </section>

    <section class="forest-band" aria-labelledby="forest-title">
      <div class="wrap forest-grid">
        <div class="forest-intro">
          <h2 id="forest-title">Your team decides when AI steps in.</h2>
          <p>Leadbase keeps the assistant’s answers and the choices around them in your team’s hands.</p>
          <p class="forest-link"><a class="text-link text-link-light" href="/controls/">Explore controls ${arrow}</a></p>
        </div>
        <dl class="forest-rows">
          <div class="forest-row">
            <dt>Approved knowledge</dt>
            <dd>The assistant answers from the live, approved knowledge version, so your team decides what it can say.</dd>
          </div>
          <div class="forest-row">
            <dt>Human takeover</dt>
            <dd>A team member can read the conversation and take over the reply at any time.</dd>
          </div>
          <div class="forest-row">
            <dt>Communication preferences</dt>
            <dd>Consent and opt-outs are recorded per channel. A stop request ends contact on every channel.</dd>
          </div>
        </dl>
      </div>
    </section>

    <section class="section faq-home" aria-labelledby="faq-title">
      <div class="wrap faq-grid">
        <div class="faq-intro">
          <h2 id="faq-title">Questions about Leadbase</h2>
        </div>
        <div>
          ${faqList(FAQS.slice(0, 5))}
          <p class="section-link">${textLink("/faq/", "All questions")}</p>
        </div>
      </div>
    </section>

    ${ctaBand()}`;
}
