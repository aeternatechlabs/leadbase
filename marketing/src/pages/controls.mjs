import { esc, arrow } from "../components/escape.mjs";
import { breadcrumb, ctaBand, textLink } from "../components/layout.mjs";

const CONTROLS = [
  {
    name: "Role access",
    body: "Roles carry permissions with a scope of own, team or all. Only a role with the right permission can read, write, assign, call or change settings.",
  },
  {
    name: "Team assignment",
    body: "Work goes to an on-duty person with the right permission for the line. Managers and team leads can reassign within their scope, and each change is recorded.",
  },
  {
    name: "Approved knowledge",
    body: "The assistant answers from the live, approved knowledge version. Draft entries stay out of customer replies until someone approves them.",
  },
  {
    name: "Human takeover",
    body: "A team member can read a conversation and take over the reply. The assistant stops replying in that thread while a person owns it.",
  },
  {
    name: "Communication preferences",
    body: "Consent, opt-outs and suppression are recorded per channel. A stop request suppresses the contact on every channel at once.",
  },
  {
    name: "Audit history",
    body: "Writes by a person, and sensitive reads such as recording playback, add a row to the audit log that admins can review.",
  },
];

export function controlsPage() {
  return `
    <section class="section page-top controls-page" aria-labelledby="page-title">
      <div class="wrap">
        ${breadcrumb([{ label: "Home", href: "/" }, { label: "Controls" }])}
        <div class="page-intro">
          <h1 id="page-title">Decide who can act and when.</h1>
          <p class="lead">Leadbase keeps the assistant, the team’s access and the customer’s choices under settings your admins control.</p>
        </div>

        <dl class="control-table">
          <div class="control-head" aria-hidden="true"><dt>Control</dt><dd>What it changes</dd></div>
          ${CONTROLS.map(
            (c) => `
          <div class="control-row">
            <dt>${esc(c.name)}</dt>
            <dd>${esc(c.body)}</dd>
          </div>`,
          ).join("\n")}
        </dl>

        <div class="controls-example">
          <div class="handoff-head">
            <h2>From AI reply to a person’s reply</h2>
            <p>One sample thread shows where the assistant stops and a team member takes over.</p>
          </div>
          <div class="app controls-thread">
            <div class="chat">
              <div class="msg msg-in"><p class="msg-meta"><span>Kavya Rao</span><span class="msg-time">2:07 pm</span></p><div class="bubble bubble-in">Do you offer a monthly plan for a small print shop?</div></div>
              <div class="msg msg-out"><p class="msg-meta"><span class="msg-label">AI assistant · Approved knowledge</span><span class="msg-time">2:08 pm</span></p><div class="bubble bubble-out">I can help with general questions. Our team confirms the right plan for your business.</div></div>
              <div class="msg msg-in"><p class="msg-meta"><span>Kavya Rao</span><span class="msg-time">2:09 pm</span></p><div class="bubble bubble-in">Could you call me after 4 today?</div></div>
              <div class="handoff-strip">
                <span class="handoff-dot" aria-hidden="true"></span>
                <div><p class="handoff-title">Handoff · Assigned to Priya Shah</p><p class="handoff-copy">A team member now owns the thread. The assistant does not reply here.</p></div>
              </div>
              <div class="msg msg-out"><p class="msg-meta"><span class="msg-label">Priya Shah · Team member</span><span class="msg-time">2:12 pm</span></p><div class="bubble bubble-out">I’ll call you at 4:15 pm.</div></div>
            </div>
          </div>
          <p class="caption">Sample data · Thread from the sample enquiry</p>
        </div>

        <p class="controls-note">This page describes product controls. It cannot substitute for legal notices.</p>
        <p class="section-link">${textLink("/tour/", "See the controls in the product tour")}</p>
      </div>
    </section>
    ${ctaBand()}`;
}
