(() => {
  if (document.getElementById("ip-limit-fab")) return;
  const fab = document.createElement("button");
  fab.id = "ip-limit-fab";
  fab.textContent = "Online / Bans";
  fab.style.cssText = "position:fixed;right:18px;bottom:18px;z-index:9999;background:#2563eb;color:#fff;border:none;border-radius:999px;padding:10px 16px;font-weight:600;font-size:13px;box-shadow:0 4px 12px rgba(0,0,0,.18);cursor:pointer;";
  const box = document.createElement("div");
  box.id = "ip-limit-box";
  box.style.cssText = "display:none;position:fixed;right:18px;bottom:64px;z-index:9999;width:320px;max-height:70vh;overflow:auto;background:#fff;color:#111827;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 10px 25px rgba(0,0,0,.15);padding:14px;font-family:system-ui,sans-serif;font-size:13px;";
  document.body.appendChild(fab);
  document.body.appendChild(box);
  async function load() {
    box.innerHTML = "<div>Loading...</div>";
    try {
      const r = await fetch("/api/iplimit/status", { credentials: "same-origin" });
      if (!r.ok) { box.innerHTML = '<div style="color:#dc2626">Login required or API error</div>'; return; }
      const d = await r.json();
      const onEntries = Object.entries(d.online || {});
      let h = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><strong>Online IPs & Bans</strong><button id="ip-lim-ref" style="border:1px solid #d1d5db;background:#f9fafb;border-radius:6px;padding:2px 8px;cursor:pointer;font-size:12px">Refresh</button></div>';
      h += '<div style="font-weight:600;margin:6px 0 4px;color:#059669">Online Users (' + onEntries.length + ')</div>';
      if (!onEntries.length) h += '<div style="color:#6b7280;margin-bottom:8px">No active clients in last 2m</div>';
      for (const [em, ips] of onEntries) {
        h += '<div style="padding:4px 0;border-bottom:1px solid #f3f4f6"><b>' + em + '</b>: ' + ips.join(", ") + '</div>';
      }
      const bans = d.banned || [];
      h += '<div style="font-weight:600;margin:10px 0 4px;color:#dc2626">Banned IPs (' + bans.length + ')</div>';
      if (!bans.length) h += '<div style="color:#6b7280">No banned IPs</div>';
      for (const ip of bans) {
        h += '<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid #f3f4f6"><span>' + ip + '</span><button data-unban="' + ip + '" style="background:#ef4444;color:#fff;border:none;border-radius:6px;padding:2px 8px;cursor:pointer;font-size:12px">Unban</button></div>';
      }
      box.innerHTML = h;
      const ref = document.getElementById("ip-lim-ref");
      if (ref) ref.onclick = load;
      box.querySelectorAll("[data-unban]").forEach(btn => {
        btn.onclick = async () => {
          const ip = btn.getAttribute("data-unban");
          btn.disabled = true; btn.textContent = "...";
          await fetch("/api/iplimit/unban", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ ip }) });
          load();
        };
      });
    } catch (e) { box.innerHTML = '<div style="color:#dc2626">Error: ' + e.message + '</div>'; }
  }
  fab.onclick = () => {
    const show = box.style.display === "none";
    box.style.display = show ? "block" : "none";
    if (show) load();
  };
})();
