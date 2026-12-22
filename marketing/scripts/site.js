// Leadbase marketing site: progressive enhancements only.
// Native modules, no dependencies. Everything works without this file.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// Keep the current destination explicit in both menus and the footer.
for (const link of $$(".desk-nav a, .mobile-nav a, .footer-col a")) {
  if (link.pathname === location.pathname) link.setAttribute("aria-current", "page");
}

// The illustration is complete at rest, including without JavaScript.
const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
const graphics = $$(".voice-art, .cta-band");
if (graphics.length && motion.matches && "IntersectionObserver" in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("in-view");
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.25 },
  );
  graphics.forEach((graphic) => observer.observe(graphic));
}

/* ---------- Header scroll hairline ---------- */
const header = $("[data-header]");
if (header) {
  const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 4);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });
}

/* ---------- Desktop disclosure menus ---------- */
const navItems = $$(".nav-item").map((item) => {
  const trigger = $(".nav-trigger", item);
  const panel = trigger ? document.getElementById(trigger.getAttribute("aria-controls")) : null;
  return { item, trigger, panel };
});

function closeMenu(entry, returnFocus = false) {
  if (!entry.trigger || !entry.panel) return;
  entry.trigger.setAttribute("aria-expanded", "false");
  entry.panel.hidden = true;
  if (returnFocus) entry.trigger.focus();
}

function openMenu(entry) {
  navItems.forEach((other) => {
    if (other !== entry) closeMenu(other);
  });
  entry.trigger.setAttribute("aria-expanded", "true");
  entry.panel.hidden = false;
}

navItems.forEach((entry) => {
  if (!entry.trigger || !entry.panel) return;
  entry.item.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !entry.item.contains(event.relatedTarget)) closeMenu(entry);
  });
  entry.trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    const isOpen = entry.trigger.getAttribute("aria-expanded") === "true";
    if (isOpen) closeMenu(entry);
    else openMenu(entry);
  });
});

document.addEventListener("click", (event) => {
  navItems.forEach((entry) => {
    if (!entry.panel || entry.panel.hidden) return;
    if (!entry.item.contains(event.target)) closeMenu(entry);
  });
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const open = navItems.find((entry) => entry.trigger?.getAttribute("aria-expanded") === "true");
  if (open) {
    closeMenu(open, true);
  }
});

/* ---------- Mobile menu (modal disclosure) ---------- */
const mobileMenu = document.getElementById("mobile-menu");
const menuToggle = $(".menu-toggle");
const menuClose = $(".menu-close");

if (mobileMenu && menuToggle) {
  let backgroundNodes = [];
  const focusable = () =>
    $$(
      'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
      mobileMenu,
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);

  const openMobile = () => {
    mobileMenu.hidden = false;
    mobileMenu.scrollTop = 0;
    menuToggle.setAttribute("aria-expanded", "true");
    document.documentElement.classList.add("menu-open");
    backgroundNodes = [$(".skip-link"), $("main"), $(".site-footer"), header].filter(Boolean);
    backgroundNodes.forEach((node) => node.setAttribute("inert", ""));
    const first = menuClose || focusable()[0];
    if (first) first.focus();
  };

  const closeMobile = (returnFocus = true) => {
    mobileMenu.hidden = true;
    menuToggle.setAttribute("aria-expanded", "false");
    document.documentElement.classList.remove("menu-open");
    backgroundNodes.forEach((node) => node.removeAttribute("inert"));
    if (returnFocus) menuToggle.focus();
  };

  menuToggle.addEventListener("click", () => {
    if (mobileMenu.hidden) openMobile();
    else closeMobile();
  });
  if (menuClose) menuClose.addEventListener("click", () => closeMobile());

  mobileMenu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMobile();
      return;
    }
    if (event.key !== "Tab") return;
    const list = focusable();
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  window.addEventListener("resize", () => {
    if (window.innerWidth < 1024) navItems.forEach((item) => closeMenu(item));
    else if (!mobileMenu.hidden) {
      closeMobile(false);
      $(".desk-nav .nav-trigger")?.focus();
    }
  });
}

document.documentElement.classList.replace("no-js", "js");

/* ---------- Home: three switchable scenes ---------- */
const whos = $(".whos");
if (whos) {
  const links = $$("[data-step-link]", whos);
  const panels = $$("[data-step-panel]", whos);
  const rows = $$(".whos-step", whos);
  const activate = (n) => {
    links.forEach((link) => {
      const on = link.dataset.stepLink === n;
      link.classList.toggle("is-active", on);
      link.setAttribute("aria-expanded", String(on));
      if (on) link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.stepPanel !== n;
    });
    rows.forEach((row) => row.classList.toggle("is-active", row.dataset.step === n));
  };
  links.forEach((link) => {
    link.setAttribute("role", "button");
    link.addEventListener("keydown", (event) => {
      if (event.key === " ") {
        event.preventDefault();
        link.click();
      }
    });
    link.addEventListener("click", (event) => {
      event.preventDefault();
      activate(link.dataset.stepLink);
      // The previous scene may have collapsed above the tapped row.
      link.scrollIntoView({ block: "nearest" });
    });
  });
  activate("1");
  // Only share a grid cell once the other scenes are hidden.
  whos.classList.add("is-ready");
}

/* ---------- Product tour ---------- */
const tour = $("[data-tour]");
if (tour && document.documentElement.classList.contains("js")) {
  const scenes = $$("[data-tour-scene]", tour);
  const steps = $$("[data-tour-go]", tour);
  const prev = $("[data-tour-prev]", tour);
  const next = $("[data-tour-next]", tour);
  const demo = $("[data-tour-demo]", tour);
  const replay = $("[data-tour-replay]", tour);
  const counter = $("[data-tour-counter]", tour);
  const live = $("[data-tour-live]", tour);
  const total = scenes.length;
  let current = 0;
  let timer = 0;

  const stepFromHash = () => {
    const match = /^#step-([1-9])$/.exec(location.hash);
    if (!match) return 0;
    const n = Number(match[1]);
    return n >= 1 && n <= total ? n : 0;
  };

  const announce = (n) => {
    const title = $(`#step-${n} .scene-title`, tour)?.textContent ?? "";
    if (!live) return;
    live.textContent = "";
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      live.textContent = `Step ${n} of ${total}: ${title}`;
    }, 60);
  };

  const render = (n, { push = false, announceChange = false } = {}) => {
    const changed = n !== current;
    const active = document.activeElement;
    current = n;
    scenes.forEach((scene) => {
      const on = Number(scene.dataset.tourScene) === n;
      scene.hidden = !on;
    });
    steps.forEach((link) => {
      if (Number(link.dataset.tourGo) === n) link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    });
    if (counter) counter.textContent = `Step ${n} of ${total}`;
    if (prev) prev.disabled = n === 1;
    if (next) next.hidden = n === total;
    if (demo) demo.hidden = n !== total;
    if (replay) replay.hidden = n !== total;
    if (changed) {
      if (active === next && n === total) demo.focus({ preventScroll: true });
      if ((active === prev && n === 1) || ((active === demo || active === replay) && n !== total))
        next.focus({ preventScroll: true });
    }
    if (push) {
      const url = `#step-${n}`;
      if (location.hash !== url) {
        // Reflect the step in the URL without letting the browser jump to the anchor.
        const y = window.scrollY;
        history.pushState({ step: n }, "", url);
        if (window.scrollY !== y) window.scrollTo(0, y);
      }
    }
    if (changed && announceChange) announce(n);
  };

  const go = (n, options) => {
    const target = Math.min(total, Math.max(1, n));
    render(target, options);
  };

  const syncFromLocation = () => {
    const fromHash = stepFromHash();
    if (fromHash) {
      if (fromHash !== current) render(fromHash, { announceChange: true });
    } else {
      render(1, { announceChange: false });
      // Keep the plain /tour/ URL clean on first load; drop an invalid fragment.
      if (location.hash.startsWith("#step-"))
        history.replaceState({ step: 1 }, "", location.pathname + location.search);
    }
  };

  const goWithFocus = (n) => {
    const onStep = steps.includes(document.activeElement);
    go(n, { push: true, announceChange: true });
    if (onStep) steps[current - 1].focus();
  };

  if (prev) prev.addEventListener("click", () => goWithFocus(current - 1));
  if (next) next.addEventListener("click", () => goWithFocus(current + 1));
  if (replay) replay.addEventListener("click", () => goWithFocus(1));
  steps.forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      go(Number(link.dataset.tourGo), { push: true, announceChange: true });
    });
  });

  tour.addEventListener("keydown", (event) => {
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const target = current + delta;
      if (target < 1 || target > total) return;
      event.preventDefault();
      goWithFocus(target);
    } else if (event.key === "Home") {
      event.preventDefault();
      goWithFocus(1);
    } else if (event.key === "End") {
      event.preventDefault();
      goWithFocus(total);
    }
  });

  window.addEventListener("popstate", syncFromLocation);
  window.addEventListener("hashchange", syncFromLocation);

  // Initial state from the URL. A plain load stays on step 1 without a scroll jump.
  const initial = stepFromHash();
  current = 0;
  render(initial || 1, { push: false });
  if (!initial && location.hash.startsWith("#step-"))
    history.replaceState({ step: 1 }, "", location.pathname + location.search);
}

/* ---------- Demo request ---------- */
const demoForm = $("[data-demo-form]");
if (demoForm) {
  const mode = demoForm.dataset.demoMode;
  const cover = $("#cover", demoForm);
  const coverCount = $("[data-cover-count]", demoForm);
  const topic = $("#topic", demoForm);
  const topicError = $("#topic-error", demoForm);
  const draft = $("[data-demo-text]", demoForm);
  const draftPanel = $("[data-demo-draft]", demoForm);
  const status = $("[data-demo-status]", demoForm);
  const copyBtn = $("[data-demo-copy]", demoForm);
  const emailBlock = $("[data-demo-email]", demoForm);
  const mailto = $("[data-demo-mailto]", demoForm);
  const contact = emailBlock?.querySelector("strong")?.textContent?.trim() ?? "";

  const updateCount = () => {
    if (!cover || !coverCount) return;
    coverCount.textContent = `${cover.value.length} of 600`;
  };
  if (cover) {
    cover.addEventListener("input", updateCount);
    updateCount();
  }

  const fieldValue = (name) => {
    const el = demoForm.elements.namedItem(name);
    return el && typeof el.value === "string" ? el.value.trim() : "";
  };

  const buildSummary = () => {
    const lines = ["Leadbase demo request", ""];
    lines.push(`Topic: ${fieldValue("topic")}`);
    lines.push(`Team size: ${fieldValue("teamSize") || "Not given"}`);
    lines.push("");
    lines.push("What should we cover?");
    lines.push(fieldValue("cover") || "(Not given)");
    return lines.join("\n");
  };

  const updateMailto = () => {
    if (!mailto) return;
    const body = draft ? draft.value : buildSummary();
    mailto.href = `mailto:${contact}?subject=${encodeURIComponent("Leadbase demo request")}&body=${encodeURIComponent(body)}`;
  };

  const clearStatus = () => {
    if (status) status.textContent = "";
  };

  const copyDraft = async () => {
    if (!draft) return;
    clearStatus();
    const text = draft.value;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      draft.focus();
      draft.select();
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
    }
    if (copied) {
      if (status) status.textContent = "Copied";
    } else if (status) {
      draft.focus();
      draft.select();
      status.textContent =
        "Copy didn’t work in this browser. The text is selected: copy it with Ctrl+C (or ⌘C).";
    }
  };
  if (copyBtn) copyBtn.addEventListener("click", copyDraft);
  if (draft) {
    draft.addEventListener("input", () => {
      clearStatus();
      updateMailto();
    });
  }

  if (mode === "local" || mode === "email") {
    demoForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const validTopic = !!fieldValue("topic");
      if (topic) topic.setAttribute("aria-invalid", validTopic ? "false" : "true");
      if (topicError) topicError.hidden = validTopic;
      if (!validTopic) {
        topic?.focus();
        return;
      }
      if (draft) draft.value = buildSummary();
      if (draftPanel) draftPanel.hidden = false;
      if (emailBlock) emailBlock.hidden = false;
      updateMailto();
      clearStatus();
      if (draft) draft.focus();
    });
    if (topic) {
      topic.addEventListener("change", () => {
        if (fieldValue("topic")) {
          topic.setAttribute("aria-invalid", "false");
          if (topicError) topicError.hidden = true;
        }
      });
    }
  }

  if (mode === "endpoint") {
    const endpoint = demoForm.dataset.demoEndpoint;
    const submit = $("[data-demo-submit]", demoForm);
    const summary = $("[data-demo-summary]", demoForm);
    const success = $("[data-demo-success]", demoForm);
    const fallback = $(".fallback", demoForm);
    fallback?.addEventListener("toggle", () => {
      if (fallback.open && draft && !draft.value) draft.value = buildSummary();
    });
    let sending = false;

    const setError = (id, message) => {
      const field = $(`[data-field="${id}"]`, demoForm);
      const input = field?.querySelector("input, select, textarea");
      const error = $(`#${id}-error`, demoForm);
      if (input) input.setAttribute("aria-invalid", message ? "true" : "false");
      if (error) {
        if (message) {
          error.textContent = message;
          error.hidden = false;
        } else {
          error.hidden = true;
        }
      }
      return Boolean(message);
    };

    const validate = () => {
      const invalid = [];
      if (!fieldValue("name")) invalid.push(["name", "Enter your name."]);
      else setError("name", "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(fieldValue("email")))
        invalid.push(["work-email", "Enter a valid work email address."]);
      else setError("work-email", "");
      if (!fieldValue("topic"))
        invalid.push(["topic", "Choose a topic so we know what to prepare."]);
      else setError("topic", "");
      invalid.forEach(([id, message]) => setError(id, message));
      return invalid;
    };

    ["name", "work-email", "topic"].forEach((id) => {
      const input = $(`#${id}`, demoForm);
      input?.addEventListener("input", () => setError(id, ""));
      input?.addEventListener("change", () => setError(id, ""));
    });

    demoForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (sending) return;
      if (summary) {
        summary.hidden = true;
        summary.textContent = "";
      }
      const invalid = validate();
      if (invalid.length) {
        const first = $(`#${invalid[0][0]}`, demoForm);
        first?.focus();
        return;
      }
      if (!endpoint) {
        if (summary) {
          summary.hidden = false;
          summary.textContent =
            "The demo request address is not configured. Copy the request text below instead.";
        }
        return;
      }
      if (draft && !fallback?.open) draft.value = buildSummary();
      sending = true;
      const originalLabel = submit ? submit.textContent : "";
      if (submit) {
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
        submit.textContent = "Sending…";
      }
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      let failure = "";
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            name: fieldValue("name"),
            email: fieldValue("email"),
            teamSize: fieldValue("teamSize"),
            topic: fieldValue("topic"),
            cover: fieldValue("cover"),
          }),
          signal: controller.signal,
        });
        let data = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        if (res.ok && data && data.accepted === true) {
          window.clearTimeout(timeout);
          sending = false;
          if (submit) submit.hidden = true;
          if (summary) summary.hidden = true;
          if (success) {
            success.hidden = false;
            success.setAttribute("tabindex", "-1");
            success.focus();
          }
          return;
        }
        if (res.status === 429) {
          failure = "Too many requests. Wait a moment and try again.";
        } else if (res.status === 400 || res.status === 422) {
          failure =
            (data && (data.error?.message || data.message)) || "Check the fields and try again.";
        } else {
          failure =
            "We couldn’t send the request. Your details are still here: try again, or copy the request text below.";
        }
      } catch (error) {
        failure =
          error && error.name === "AbortError"
            ? "The request timed out. Check your connection and try again."
            : "We couldn’t reach the demo service. Your details are still here: try again, or copy the request text below.";
      } finally {
        window.clearTimeout(timeout);
      }
      sending = false;
      if (submit) {
        submit.disabled = false;
        submit.removeAttribute("aria-busy");
        submit.textContent = originalLabel || "Request a demo";
      }
      if (summary) {
        summary.hidden = false;
        summary.textContent = failure;
        summary.tabIndex = -1;
        summary.focus();
      }
    });
  }
}
