// Connects the WorkPass screens (built for the desktop window) to a WorkPass backend over the network.
// The desktop window gets `window.netraiq` from Electron; in a browser this file provides it instead.
// Requests go to the same address as the page (serve.py), which forwards them to the backend on the Pi.
window.netraiq = {
  api: async (method, url, body) => {
    try {
      const r = await fetch("/ipc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, url, body }),
      });
      const j = await r.json().catch(() => ({ error: `backend answered ${r.status}` }));
      return r.ok && typeof j.status === "number" ? j : { status: r.status || 502, data: { error: j.error || "backend not reachable" } };
    } catch {
      return { status: 503, data: { error: "Cannot reach the WorkPass backend. Is the Pi on and on the network?" } };
    }
  },
  openLogs: () => alert("The logs are on the WorkPass backend (journalctl -u workpass on the Pi)."),
};
