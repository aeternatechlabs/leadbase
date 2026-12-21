// Only the combined frontend build checks the session. Keep the standalone preview offline.
let check;
async function refresh() {
  check?.abort();
  const controller = new AbortController();
  check = controller;
  let signedIn = false;
  try {
    const response = await fetch("__SESSION_URL__", {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    });
    signedIn = response.ok && Boolean((await response.json()).user?.id);
  } catch {
    // Keep the public page and working sign-in link available during API outages.
  }
  if (controller.signal.aborted) return;
  for (const link of document.querySelectorAll("a.signin")) {
    link.href = signedIn ? "/home/" : "/login/?start=microsoft";
    link.textContent = signedIn ? "Open dashboard" : "Sign in";
  }
}
refresh();
window.addEventListener("pageshow", (event) => {
  if (event.persisted) refresh();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
