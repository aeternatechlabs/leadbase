import { esc, arrow } from "../components/escape.mjs";
import { breadcrumb, ctaBand, textLink } from "../components/layout.mjs";

const TOPICS = ["WhatsApp", "Calling", "Leads", "Prospecting", "Team performance", "Other"];
const TEAM_SIZES = ["1–5", "6–20", "21–50", "51+"];

function options(list, placeholder) {
  return `<option value="">${esc(placeholder)}</option>${list
    .map((o) => `<option value="${esc(o)}">${esc(o)}</option>`)
    .join("")}`;
}

function fieldShell({ id, label, required = false, optional = false, control, help, error }) {
  const tag = required ? " (required)" : optional ? " (optional)" : "";
  return `
    <div class="field" data-field="${id}">
      <label for="${id}">${esc(label)}${tag}</label>
      ${help ? `<p class="field-help" id="${id}-help">${esc(help)}</p>` : ""}
      ${control}
      <p class="field-error" id="${id}-error" hidden>${error ? esc(error) : ""}</p>
    </div>`;
}

function topicExamples() {
  return `
    <ul class="topic-examples" role="list">
      <li><span class="topic-k">WhatsApp</span><p>How the assistant hands a thread to a rep, with the full exchange in view.</p></li>
      <li><span class="topic-k">Calling</span><p>A follow-up call with the customer’s request beside the record.</p></li>
      <li><span class="topic-k">Leads</span><p>Owners, stages and next tasks on one list, and what happens after a call.</p></li>
    </ul>`;
}

function localForm(mode = "local", emailHtml = "") {
  return `
    <form class="demo-form" data-demo-form data-demo-mode="${esc(mode)}" novalidate>
      <p class="form-notice" data-demo-notice>Prepare a demo request here. Nothing is sent from this page.</p>
      ${fieldShell({
        id: "team-size",
        label: "Team size",
        optional: true,
        control: `<select id="team-size" name="teamSize" class="input">${options(TEAM_SIZES, "Select team size")}</select>`,
      })}
      ${fieldShell({
        id: "topic",
        label: "Topic",
        required: true,
        help: "Pick the part of Leadbase you would most like to see.",
        control: `<select id="topic" name="topic" class="input" required aria-describedby="topic-help topic-error">${options(TOPICS, "Choose a topic")}</select>`,
        error: "Choose a topic so we know what to prepare.",
      })}
      ${fieldShell({
        id: "cover",
        label: "What should we cover?",
        optional: true,
        control: `<textarea id="cover" name="cover" class="input textarea" rows="4" maxlength="600" aria-describedby="cover-count"></textarea><p class="field-count" id="cover-count" data-cover-count>0 of 600</p>`,
      })}
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">Prepare request</button>
      </div>
      <div class="draft" data-demo-draft hidden>
        <div class="draft-head">
          <h2 class="draft-title">Your prepared request</h2>
          <p class="draft-hint">Edit the text if you like, then copy it.</p>
        </div>
        <label class="sr-only" for="draft-text">Prepared demo request text</label>
        <textarea id="draft-text" class="input textarea draft-text" rows="9" data-demo-text spellcheck="false"></textarea>
        <div class="draft-actions">
          <button type="button" class="btn btn-secondary" data-demo-copy>Copy request</button>
          <p class="copy-status" role="status" aria-live="polite" data-demo-status></p>
        </div>
      </div>
      ${emailHtml}
    </form>`;
}

function emailExtras(contact) {
  return `
    <div class="draft email-step" data-demo-email hidden>
      <p class="email-address">Approved Leadbase address: <strong>${esc(contact)}</strong></p>
      <div class="draft-actions">
        <a class="btn btn-primary" href="#" data-demo-mailto>Open email app</a>
      </div>
      <p class="draft-hint">Send the draft in your email app to finish. If no mail app opens, copy the draft and send it to ${esc(contact)}.</p>
    </div>`;
}

function endpointForm(config) {
  return `
    <form class="demo-form" data-demo-form data-demo-mode="endpoint" data-demo-endpoint="${esc(config.demoEndpoint)}" novalidate>
      <div class="form-error-summary" role="alert" hidden data-demo-summary></div>
      ${fieldShell({
        id: "name",
        label: "Name",
        required: true,
        control: `<input id="name" name="name" class="input" type="text" autocomplete="name" required maxlength="120" aria-describedby="name-error">`,
        error: "Enter your name.",
      })}
      ${fieldShell({
        id: "work-email",
        label: "Work email",
        required: true,
        control: `<input id="work-email" name="email" class="input" type="email" autocomplete="email" inputmode="email" required maxlength="200" aria-describedby="work-email-error">`,
        error: "Enter a valid work email address.",
      })}
      ${fieldShell({
        id: "team-size",
        label: "Team size",
        optional: true,
        control: `<select id="team-size" name="teamSize" class="input">${options(TEAM_SIZES, "Select team size")}</select>`,
      })}
      ${fieldShell({
        id: "topic",
        label: "Topic",
        required: true,
        control: `<select id="topic" name="topic" class="input" required aria-describedby="topic-error">${options(TOPICS, "Choose a topic")}</select>`,
        error: "Choose a topic so we know what to prepare.",
      })}
      ${fieldShell({
        id: "cover",
        label: "What should we cover?",
        optional: true,
        control: `<textarea id="cover" name="cover" class="input textarea" rows="4" maxlength="600" aria-describedby="cover-count"></textarea><p class="field-count" id="cover-count" data-cover-count>0 of 600</p>`,
      })}
      <p class="privacy-line">We use these details only to reply to your demo request. <a href="${esc(config.privacy)}" rel="noopener">Privacy notice</a></p>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary" data-demo-submit>Request a demo</button>
      </div>
      <details class="fallback">
        <summary>Copy the request text instead</summary>
        <label class="sr-only" for="draft-text">Prepared demo request text</label>
        <textarea id="draft-text" class="input textarea draft-text" rows="9" data-demo-text spellcheck="false"></textarea>
        <div class="draft-actions">
          <button type="button" class="btn btn-secondary" data-demo-copy>Copy request</button>
          <p class="copy-status" role="status" aria-live="polite" data-demo-status></p>
        </div>
      </details>
      <div class="success-panel" role="status" hidden data-demo-success>
        <h2>We received your Leadbase demo request</h2>
        <p>Your request has been accepted. The team will reply to the work email you gave.</p>
      </div>
    </form>`;
}

export function demoPage({ config, mode }) {
  const form =
    mode === "endpoint"
      ? endpointForm(config)
      : localForm(mode, mode === "email" ? emailExtras(config.contact) : "");
  return `
    <section class="section page-top demo-page" aria-labelledby="page-title">
      <div class="wrap">
        ${breadcrumb([{ label: "Home", href: "/" }, { label: "Request a demo" }])}
        <div class="demo-grid">
          <div class="demo-intro">
            <h1 id="page-title">What would you like to see in Leadbase?</h1>
            <p class="lead">Tell us how you handle enquiries today and which part of Leadbase you’d like to explore.</p>
          </div>
          <div class="demo-form-col">
            <noscript>
              <p class="form-notice">Preparing a demo request needs JavaScript in your browser. Nothing is sent from this page. You can still <a href="/tour/">take the product tour</a>.</p>
            </noscript>
            ${form}
          </div>
          <div class="demo-examples">
            ${topicExamples()}
            <p class="demo-tour">${textLink("/tour/", "Take the product tour")}</p>
          </div>
        </div>
      </div>
    </section>`;
}

export function confirmPage() {
  return `
    <section class="section page-top demo-page" aria-labelledby="page-title">
      <div class="wrap narrow">
        <h1 id="page-title">Demo request confirmation</h1>
        <p class="lead">This page confirms a Leadbase demo request after the form on the demo page accepts it.</p>
        <p>If you sent a request, the team will reply to the work email you gave. If you did not send a request, nothing was submitted.</p>
        <div class="actions">
          <a class="btn btn-primary" href="/demo/">Go to the demo page</a>
          <a class="text-link" href="/tour/">Take the product tour ${arrow}</a>
        </div>
      </div>
    </section>`;
}
