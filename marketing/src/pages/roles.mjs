import { esc, arrow } from "../components/escape.mjs";
import { breadcrumb, ctaBand, textLink } from "../components/layout.mjs";
import { badge } from "../components/exhibits.mjs";
import { ROLES, FEATURES } from "../content/site.mjs";

const featureBySlug = new Map(FEATURES.map((f) => [f.slug, f]));

const ROLE_CONTENT = {
  sales: {
    exhibit: `
      <div class="app role-card">
        <div class="conv-head">
          <div>
            <p class="conv-name">Today</p>
            <p class="conv-sub">Priya Shah · Sales</p>
          </div>
          ${badge("3 open tasks", "neutral")}
        </div>
        <ul class="task-list" role="list">
          <li class="task-row is-picked"><span class="task-check" aria-hidden="true"></span><span class="task-text"><strong>Call Kavya Rao</strong><span class="task-sub">4:15 pm · Luma Paper</span></span></li>
          <li class="task-row"><span class="task-check" aria-hidden="true"></span><span class="task-text">Send proposal<span class="task-sub">Meera Sen · Fieldstone Print</span></span></li>
          <li class="task-row"><span class="task-check" aria-hidden="true"></span><span class="task-text">Follow up with Omar Das<span class="task-sub">Kite Paper · Tomorrow</span></span></li>
        </ul>
        <div class="context-block">
          <p class="block-k">The request on the selected task</p>
          <p class="context-quote">“Could you call me after 4 today?”</p>
          <p class="context-sub">Kavya Rao · WhatsApp · 2:09 pm</p>
        </div>
        <dl class="detail-list">
          <div class="detail-row"><dt>Outcome</dt><dd>Interested · Call back</dd></div>
          <div class="detail-row"><dt>Next task</dt><dd>Send proposal · Tomorrow at 10:00 am</dd></div>
        </dl>
      </div>
      <p class="caption">Sample data · Today’s tasks with the request and outcome beside them</p>`,
    moments: [
      [
        "2:30 pm",
        "Review tasks",
        "The day opens on today’s list. The 4:15 pm call to Kavya Rao is due, so the rep knows who to call next.",
      ],
      [
        "4:15 pm",
        "Open the request",
        "The task carries the customer’s own words and the lead record. The rep checks the request before placing the team call.",
      ],
      [
        "4:24 pm",
        "Save the outcome",
        "The call outcome and note are saved on the same lead, and the next task is already due tomorrow at 10 am.",
      ],
    ],
  },
  managers: {
    exhibit: `
      <div class="app role-card">
        <div class="conv-head">
          <div>
            <p class="conv-name">Needs attention</p>
            <p class="conv-sub">Live view · Sample data</p>
          </div>
          ${badge("2 follow-ups", "warning")}
        </div>
        <ul class="attention-list" role="list">
          <li><span class="att-main">Kite Paper</span><span class="att-sub">Next step overdue since 2:00 pm · Priya Shah</span>${badge("Overdue", "warning")}</li>
          <li><span class="att-main">Elm Stationery</span><span class="att-sub">Untouched since Monday · Asha Roy</span>${badge("No activity", "warning")}</li>
        </ul>
        <dl class="stat-row">
          <div><dt>Untouched</dt><dd>1</dd></div>
          <div><dt>Retry</dt><dd>1</dd></div>
          <div><dt>Next step due</dt><dd>2</dd></div>
          <div><dt>Total</dt><dd>4</dd></div>
        </dl>
        <p class="scene-note">Sample data · Each count opens the records behind it.</p>
      </div>
      <p class="caption">Sample data · The same records behind Pending now and Needs attention</p>`,
    moments: [
      [
        "9:00 am",
        "Review pending work",
        "Pending now shows untouched, retry and next-step counts. Needs attention points to the follow-ups that crossed the team’s rules.",
      ],
      [
        "9:10 am",
        "Inspect the records",
        "Each number opens exactly what it counts, so a manager can read the reason before asking anyone about it.",
      ],
      [
        "9:20 am",
        "Check the owner",
        "The owner, stage and next task sit on each record. When work has to move, reassignment is a deliberate step.",
      ],
    ],
  },
  "lead-generation": {
    exhibit: `
      <div class="app role-card">
        <div class="conv-head">
          <div>
            <p class="conv-name">Kraft & Fold Studio</p>
            <p class="conv-sub">Printing · Bengaluru</p>
          </div>
          ${badge("Needs review", "warning")}
        </div>
        <ul class="check-list" role="list">
          <li class="check-ok">${badge("Found", "neutral")} Business name and category</li>
          <li class="check-ok">${badge("Found", "neutral")} Area and phone number</li>
          <li class="check-miss">${badge("Missing", "warning")} Website not found</li>
        </ul>
        <div class="handoff-strip">
          <span class="handoff-dot" aria-hidden="true"></span>
          <div><p class="handoff-title">Ready record: Elm Stationery</p><p class="handoff-copy">Assigned to Asha Roy · Lead generation</p></div>
        </div>
        <p class="perm-copy">Assignment alone does not give permission to call. Calling needs its own checks.</p>
      </div>
      <p class="caption">Sample data · A record that needs review beside one that is ready to assign</p>`,
    moments: [
      [
        "9:30 am",
        "Check missing details",
        "Kraft & Fold Studio has a business name, category and phone, but no website on file. It stays apart from ready prospects.",
      ],
      [
        "10:05 am",
        "Verify the record",
        "Elm Stationery is checked and marked ready: business details confirmed, phone present and not suppressed.",
      ],
      [
        "10:15 am",
        "Assign an eligible owner",
        "Asha Roy works in the prospect’s line. She now owns the follow-up, and any call still needs the separate calling checks.",
      ],
    ],
  },
  owners: {
    exhibit: `
      <div class="app role-card">
        <div class="conv-head">
          <div>
            <p class="conv-name">Kavya Rao · Luma Paper</p>
            <p class="conv-sub">One enquiry, traced end to end</p>
          </div>
          ${badge("Qualified", "teal")}
        </div>
        <ul class="trace" role="list">
          <li><span class="trace-time">2:08 pm</span><span class="trace-who">AI assistant</span><p>“I can help with general questions or bring in a sales rep.”</p></li>
          <li><span class="trace-time">2:09 pm</span><span class="trace-who">Handoff</span><p>“Could you call me after 4 today?” assigned to Priya Shah.</p></li>
          <li><span class="trace-time">2:12 pm</span><span class="trace-who">Priya Shah</span><p>“I’ll call you at 4:15 pm.”</p></li>
          <li><span class="trace-time">4:24 pm</span><span class="trace-who">Team call</span><p>Call completed. Note: “Asked for a written proposal.” Stage set to Qualified.</p></li>
          <li><span class="trace-time">Tomorrow</span><span class="trace-who">Next task</span><p>Send proposal at 10:00 am · Priya Shah.</p></li>
        </ul>
      </div>
      <p class="caption">Sample data · Every step is written on the same record</p>`,
    moments: [
      [
        "2:08 pm",
        "See AI’s reply",
        "The assistant answered from approved knowledge and said it was an assistant. The first reply stays on the record.",
      ],
      [
        "2:09 pm",
        "Identify the human owner",
        "Kavya asked for a call. The thread moved to Handoff and Priya Shah took ownership.",
      ],
      [
        "4:24 pm",
        "Review the outcome",
        "The call is marked completed, the stage is Qualified and a proposal task is due tomorrow at 10 am.",
      ],
    ],
  },
};

export function rolePages() {
  return Object.fromEntries(
    ROLES.map((r) => {
      const c = ROLE_CONTENT[r.slug];
      const f = featureBySlug.get(r.feature);
      const h1Html = esc(r.h1).replace(/follow-up/g, '<span class="nowrap">follow-up</span>');
      return [
        r.slug,
        () => `
    <section class="section page-top role-page" aria-labelledby="page-title">
      <div class="wrap">
        ${breadcrumb([{ label: "Home", href: "/" }, { label: "Solutions" }, { label: r.name }])}
        <div class="role-hero">
          <h1 id="page-title">${h1Html}</h1>
          <blockquote class="role-question"><p>“${esc(r.question)}”</p></blockquote>
        </div>
        <div class="role-grid">
          <div class="role-main">
            <figure class="exhibit role-exhibit">${c.exhibit}</figure>
          </div>
          <div class="role-side">
            <h2>Three moments in the day</h2>
            <ol class="moment-list" role="list">
              ${c.moments
                .map(
                  ([time, title, body]) => `
                <li>
                  <p class="moment-time">${esc(time)}</p>
                  <h3>${esc(title)}</h3>
                  <p>${esc(body)}</p>
                </li>`,
                )
                .join("\n")}
            </ol>
          </div>
        </div>
        <p class="next-feature"><span class="next-k">Related feature</span> ${textLink(`/product/${f.slug}/`, f.name)}</p>
      </div>
    </section>
    ${ctaBand()}`,
      ];
    }),
  );
}
