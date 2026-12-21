import { esc, arrow } from "../components/escape.mjs";
import { breadcrumb, ctaBand, textLink } from "../components/layout.mjs";
import { badge, timeline } from "../components/exhibits.mjs";
import { FEATURES } from "../content/site.mjs";

export function productPage() {
  return `
    <section class="section page-top product-page" aria-labelledby="page-title">
      <div class="wrap">
        ${breadcrumb([{ label: "Home", href: "/" }, { label: "Product" }])}
        <div class="page-intro">
          <h1 id="page-title">One record for the conversation and the work that follows.</h1>
          <p class="lead">Kavya Rao asked for a call after 4 pm. Here is the same record, annotated, at every step of the promise.</p>
        </div>

        <figure class="exhibit product-annotated">
          <div class="annotated-record">
            <div class="app record-card">
              <div class="conv-head">
                <div class="conv-person">
                  <span class="avatar" aria-hidden="true">KR</span>
                  <div>
                    <p class="conv-name">Kavya Rao</p>
                    <p class="conv-sub">Luma Paper · WhatsApp · Today</p>
                  </div>
                </div>
                ${badge("Qualified", "teal")}
              </div>
              <div class="note-block">
                <p class="block-k">The request · 2:09 pm</p>
                <p class="note-text">“Could you call me after 4 today?”</p>
              </div>
              <dl class="detail-list">
                <div class="detail-row"><dt>Owner</dt><dd>Priya Shah</dd></div>
                <div class="detail-row"><dt>Stage</dt><dd>${badge("Qualified", "teal")}</dd></div>
                <div class="detail-row"><dt>Note</dt><dd>“Asked for a written proposal.”</dd></div>
                <div class="detail-row"><dt>Next task</dt><dd>Send proposal · Tomorrow at 10:00 am</dd></div>
              </dl>
              <div class="record-foot">
                ${timeline([
                  { time: "2:09 pm", text: "Request received", state: "done" },
                  { time: "4:24 pm", text: "Team call completed", state: "done" },
                  { time: "Tomorrow", text: "Send proposal at 10:00 am", state: "next" },
                ])}
              </div>
            </div>
            <ul class="record-notes" role="list" aria-label="Annotations on the sample record">
              <li><span class="note-k">Conversation</span><p>The customer’s own words stay at the top, with the channel and time.</p></li>
              <li><span class="note-k">Commitment</span><p>A named owner makes the call and saves what happened.</p></li>
              <li><span class="note-k">Next step</span><p>The record ends with one task that has a due time.</p></li>
            </ul>
          </div>
          <figcaption class="caption">Sample data · Kavya Rao’s record after the 4:24 pm call</figcaption>
        </figure>

        <div class="index-head">
          <h2>Nine parts of the workspace</h2>
          <p>Each feature page shows one working example from the same fictional dataset.</p>
        </div>
        <ol class="feature-index" role="list">
          ${FEATURES.map(
            (f, i) => `
            <li>
              <a href="/product/${f.slug}/">
                <span class="index-num">${String(i + 1).padStart(2, "0")}</span>
                <span class="index-main">
                  <span class="index-name">${esc(f.name)}</span>
                  <span class="index-copy">${esc(f.index)}</span>
                </span>
                <span class="index-arrow" aria-hidden="true">→</span>
              </a>
            </li>`,
          ).join("\n")}
        </ol>

        <div class="product-end">
          <p class="product-end-copy">See the whole enquiry move from the first reply to the next action.</p>
          <div class="actions">
            <a class="btn btn-primary" href="/tour/">Take the product tour</a>
            <a class="text-link" href="/demo/">Request a demo ${arrow}</a>
          </div>
        </div>
      </div>
    </section>
    ${ctaBand()}`;
}
