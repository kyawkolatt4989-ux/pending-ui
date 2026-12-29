(function () {
  const KEY = "pending_ui_theme";
  const STYLE_ID = "pending-ui-dark-style";
  const BTN_ID = "pending-ui-theme-toggle";
  const DARK_CSS = `
    html[data-theme="dark"], html[data-theme="dark"] body { background: #0b1120 !important; color: #f8fafc !important; }
    html[data-theme="dark"] .panel-card, html[data-theme="dark"] .card, html[data-theme="dark"] .stat-card,
    html[data-theme="dark"] .metric-card, html[data-theme="dark"] .summary-card, html[data-theme="dark"] .dashboard-card,
    html[data-theme="dark"] .modal-content, html[data-theme="dark"] .login-card, html[data-theme="dark"] .login-box,
    html[data-theme="dark"] .auth-card, html[data-theme="dark"] #loginPage, html[data-theme="dark"] header,
    html[data-theme="dark"] .topbar, html[data-theme="dark"] aside, html[data-theme="dark"] .sidebar,
    html[data-theme="dark"] nav, html[data-theme="dark"] table, html[data-theme="dark"] tr,
    html[data-theme="dark"] td, html[data-theme="dark"] th { background: #111827 !important; color: #f8fafc !important; border-color: #1f2937 !important; }
    html[data-theme="dark"] .status-badge, html[data-theme="dark"] .badge, html[data-theme="dark"] [class*="online"] {
      background: #064e3b !important; color: #4ade80 !important; border: 1px solid #10b981 !important; opacity: 1 !important;
    }
    html[data-theme="dark"] h1, html[data-theme="dark"] h2, html[data-theme="dark"] h3, html[data-theme="dark"] h4,
    html[data-theme="dark"] strong, html[data-theme="dark"] b, html[data-theme="dark"] .value,
    html[data-theme="dark"] .stat-value, html[data-theme="dark"] header *, html[data-theme="dark"] .brand *,
    html[data-theme="dark"] .logo * { color: #ffffff !important; opacity: 1 !important; }
    html[data-theme="dark"] p, html[data-theme="dark"] label, html[data-theme="dark"] span, html[data-theme="dark"] small,
    html[data-theme="dark"] .subtitle, html[data-theme="dark"] .muted, html[data-theme="dark"] .field-hint { color: #e2e8f0 !important; opacity: 1 !important; }
    html[data-theme="dark"] input, html[data-theme="dark"] select, html[data-theme="dark"] textarea {
      background: #0f172a !important; color: #ffffff !important; border: 1px solid #334155 !important;
    }
    html[data-theme="dark"] input::placeholder, html[data-theme="dark"] textarea::placeholder { color: #94a3b8 !important; opacity: 1 !important; }
    html[data-theme="dark"] button:not(.primary):not(.danger) { background: #1e293b !important; color: #f8fafc !important; border: 1px solid #334155 !important; }
    #${BTN_ID} {
      position: fixed !important; right: 16px !important; bottom: 18px !important; z-index: 2147483647 !important;
      display: inline-flex !important; align-items: center !important; gap: 6px !important; padding: 8px 14px !important;
      border-radius: 999px !important; border: 1px solid #38bdf8 !important; background: #0f172a !important;
      color: #f8fafc !important; font-size: 13px !important; font-weight: 600 !important; cursor: pointer !important;
      box-shadow: 0 4px 14px rgba(0,0,0,0.5) !important; visibility: visible !important; opacity: 1 !important;
    }
  `;
  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    try { localStorage.setItem(KEY, mode); } catch (e) {}
    let s = document.getElementById(STYLE_ID);
    if (!s) { s = document.createElement("style"); s.id = STYLE_ID; s.textContent = DARK_CSS; (document.head || document.documentElement).appendChild(s); }
    const b = document.getElementById(BTN_ID);
    if (b) b.textContent = mode === "dark" ? "☀️ Light" : "🌙 Dark";
  }
  function ensureToggle() {
    if (!document.body) return;
    let b = document.getElementById(BTN_ID);
    if (!b) {
      b = document.createElement("button"); b.id = BTN_ID; b.type = "button";
      b.addEventListener("click", () => applyTheme((document.documentElement.getAttribute("data-theme") || "dark") === "dark" ? "light" : "dark"));
      document.body.appendChild(b);
    }
    b.textContent = (localStorage.getItem(KEY) || "dark") === "dark" ? "☀️ Light" : "🌙 Dark";
  }
  applyTheme(localStorage.getItem(KEY) || "dark");
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ensureToggle); else ensureToggle();
  setInterval(ensureToggle, 1000);
})();
