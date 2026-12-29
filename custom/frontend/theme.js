(function () {
  const KEY = "pending_ui_theme";
  const STYLE_ID = "pending-ui-dark-style";
  const BTN_ID = "pending-ui-theme-toggle";

  const DARK_CSS = `
    html[data-theme="dark"], html[data-theme="dark"] body {
      background: #0b1120 !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .panel-card,
    html[data-theme="dark"] .card,
    html[data-theme="dark"] .stat-card,
    html[data-theme="dark"] .metric-card,
    html[data-theme="dark"] .summary-card,
    html[data-theme="dark"] .dashboard-card,
    html[data-theme="dark"] .modal-content,
    html[data-theme="dark"] header,
    html[data-theme="dark"] .topbar,
    html[data-theme="dark"] aside,
    html[data-theme="dark"] .sidebar,
    html[data-theme="dark"] nav,
    html[data-theme="dark"] table,
    html[data-theme="dark"] tr,
    html[data-theme="dark"] td,
    html[data-theme="dark"] th,
    html[data-theme="dark"] main,
    html[data-theme="dark"] section,
    html[data-theme="dark"] .content,
    html[data-theme="dark"] .grid > div,
    html[data-theme="dark"] .stats-grid > div,
    html[data-theme="dark"] .cards > div {
      background: #111827 !important;
      color: #f8fafc !important;
      border-color: #1f2937 !important;
    }
    /* High-contrast Panel Online / Status badges */
    html[data-theme="dark"] .status-badge,
    html[data-theme="dark"] .badge,
    html[data-theme="dark"] .pill,
    html[data-theme="dark"] .online,
    html[data-theme="dark"] .status,
    html[data-theme="dark"] [class*="status"],
    html[data-theme="dark"] [class*="badge"],
    html[data-theme="dark"] [class*="online"] {
      background: #064e3b !important;
      color: #4ade80 !important;
      border: 1px solid #10b981 !important;
      opacity: 1 !important;
    }
    html[data-theme="dark"] .brand,
    html[data-theme="dark"] .brand-name,
    html[data-theme="dark"] .logo,
    html[data-theme="dark"] .title,
    html[data-theme="dark"] [class*="brand"],
    html[data-theme="dark"] [class*="logo"],
    html[data-theme="dark"] h1,
    html[data-theme="dark"] h2,
    html[data-theme="dark"] h3,
    html[data-theme="dark"] h4,
    html[data-theme="dark"] strong,
    html[data-theme="dark"] b,
    html[data-theme="dark"] .value,
    html[data-theme="dark"] .stat-value,
    html[data-theme="dark"] .metric-value,
    html[data-theme="dark"] .number {
      color: #ffffff !important;
      opacity: 1 !important;
    }
    html[data-theme="dark"] p,
    html[data-theme="dark"] label,
    html[data-theme="dark"] span,
    html[data-theme="dark"] small,
    html[data-theme="dark"] li,
    html[data-theme="dark"] td,
    html[data-theme="dark"] th,
    html[data-theme="dark"] .subtitle,
    html[data-theme="dark"] .muted,
    html[data-theme="dark"] .text-muted,
    html[data-theme="dark"] .field-hint,
    html[data-theme="dark"] .card-title,
    html[data-theme="dark"] .card-subtitle {
      color: #e2e8f0 !important;
      opacity: 1 !important;
    }
    html[data-theme="dark"] input,
    html[data-theme="dark"] select,
    html[data-theme="dark"] textarea {
      background: #0f172a !important;
      color: #ffffff !important;
      border: 1px solid #334155 !important;
    }
    html[data-theme="dark"] input::placeholder,
    html[data-theme="dark"] textarea::placeholder {
      color: #94a3b8 !important;
      opacity: 1 !important;
    }
    html[data-theme="dark"] button:not(.primary):not(.danger) {
      background: #1e293b !important;
      color: #f8fafc !important;
      border: 1px solid #334155 !important;
    }
    html[data-theme="dark"] a {
      color: #38bdf8 !important;
    }
    #${BTN_ID} {
      position: fixed;
      right: 16px;
      bottom: 18px;
      z-index: 99999;
      padding: 8px 14px;
      border-radius: 999px;
      border: 1px solid #38bdf8;
      background: #0f172a;
      color: #f8fafc;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
    }
  `;

  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    try { localStorage.setItem(KEY, mode); } catch (e) {}
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = DARK_CSS;
      document.head.appendChild(style);
    }
    const btn = document.getElementById(BTN_ID);
    if (btn) btn.textContent = mode === "dark" ? "☀️ Light" : "🌙 Dark";
  }

  function mountToggle() {
    if (document.getElementById(BTN_ID) || !document.body) return;
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(cur === "dark" ? "light" : "dark");
    });
    document.body.appendChild(btn);
    applyTheme(localStorage.getItem(KEY) || "dark");
  }

  applyTheme(localStorage.getItem(KEY) || "dark");
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountToggle);
  } else {
    mountToggle();
  }
})();
(function(){const s=document.createElement("style");s.textContent="html[data-theme=\"dark\"] header *,html[data-theme=\"dark\"] .topbar *,html[data-theme=\"dark\"] .sidebar-brand *,html[data-theme=\"dark\"] .brand *,html[data-theme=\"dark\"] .logo *{color:#ffffff!important;-webkit-text-fill-color:#ffffff!important;opacity:1!important;text-shadow:none!important}html[data-theme=\"dark\"] .brand svg,html[data-theme=\"dark\"] .logo svg,html[data-theme=\"dark\"] header img[src*=\"logo\"],html[data-theme=\"dark\"] img[src*=\"logo\"]{filter:brightness(1.8) contrast(1.2)!important;opacity:1!important}";document.head.appendChild(s);})();
