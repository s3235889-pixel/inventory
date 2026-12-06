/* Tall-phone roster layout. Display-only: never writes shift data or Supabase settings. */
(() => {
  "use strict";

  const el = id => document.getElementById(id);
  const viewport = window.matchMedia("(max-width: 700px) and (orientation: portrait)");
  const preferenceKey = "Roster_TallPhone_Fit_v1";
  const container = el("tableContainer");
  const table = el("rosterTable");
  const count = el("mobileStaffCount");
  const fitBtn = el("mobileFitBtn");
  const toolsBtn = el("mobileToolsBtn");

  if (!container || !table || !count || !fitBtn || !toolsBtn) return;

  let fitStaff = true;
  let scheduledFrame = null;
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved === "on" || saved === "off") fitStaff = saved === "on";
  } catch (error) {
    console.warn("排班顯示密度偏好無法讀取", error);
  }

  const safeZoom = () => {
    const z = Number(view.zoom);
    return Number.isFinite(z) && z > 0 ? z : 0.85;
  };

  function updateLabel(visibleAll = false) {
    const persons = el("rosterBody")?.rows.length || 0;
    count.textContent = persons === 0
      ? "0 人"
      : persons + (fitStaff && viewport.matches
        ? (visibleAll ? "人 · 全員" : "人 · 可下滑")
        : " 人");
    fitBtn.setAttribute("aria-pressed", String(fitStaff));
    fitBtn.textContent = fitStaff ? "✓ 全員適配" : "全員適配";
  }

  function applyDensity() {
    scheduledFrame = null;
    if (!viewport.matches || !fitStaff || document.body.classList.contains("cloud-locked")) {
      container.style.removeProperty("--cell-h");
      updateLabel();
      return;
    }

    const people = el("rosterBody")?.rows.length || 0;
    if (!people) {
      container.style.removeProperty("--cell-h");
      updateLabel();
      return;
    }

    // The container now grows with the entire table; its height must NOT be used
    // as the fitting target, or each recalculation would grow the rows again.
    // Measure the table position in the document and the visible phone viewport.
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    const documentTop = container.getBoundingClientRect().top + window.scrollY;
    const usable = Math.max(0, viewportHeight - documentTop - 16);
    const numberOfRows = people + 2; // Two fixed calendar header rows.
    // Do not make selects too short to tap. When staff exceed screen capacity,
    // ordinary vertical scrolling remains available.
    const physicalHeight = Math.max(28, Math.min(44, Math.floor(usable / numberOfRows)));
    container.style.setProperty("--cell-h", (physicalHeight / safeZoom()).toFixed(3) + "px");

    updateLabel(numberOfRows * physicalHeight <= usable);
  }

  function scheduleDensity() {
    if (scheduledFrame !== null) cancelAnimationFrame(scheduledFrame);
    scheduledFrame = requestAnimationFrame(applyDensity);
  }

  function toggleTools() {
    const expanded = document.body.classList.toggle("roster-tools-open");
    toolsBtn.setAttribute("aria-expanded", String(expanded));
    toolsBtn.textContent = expanded ? "✕ 收合" : "⚙ 工具";
    scheduleDensity();
  }

  function toggleFit() {
    fitStaff = !fitStaff;
    try {
      localStorage.setItem(preferenceKey, fitStaff ? "on" : "off");
    } catch (error) {
      console.warn("排班顯示密度偏好無法儲存", error);
    }
    scheduleDensity();
  }

  toolsBtn.addEventListener("click", toggleTools);
  fitBtn.addEventListener("click", toggleFit);

  // Existing app rerenders its whole roster when changing months/staff/branch.
  // Keep the density and count aligned without touching the schedule data.
  const formerRender = window.renderCalendar;
  if (typeof formerRender === "function") {
    window.renderCalendar = function (...args) {
      const value = formerRender.apply(this, args);
      scheduleDensity();
      return value;
    };
  }

  const formerApplyZoom = window.applyZoom;
  if (typeof formerApplyZoom === "function") {
    window.applyZoom = function (...args) {
      const value = formerApplyZoom.apply(this, args);
      scheduleDensity();
      return value;
    };
  }

  window.addEventListener("resize", scheduleDensity, {passive: true});
  window.addEventListener("orientationchange", scheduleDensity);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", scheduleDensity, {passive: true});
  }
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(scheduleDensity);
    // Observe the toolbar (height changes when expanded); do not observe the
    // auto-height grid, because its cell height is an output of this calculation.
    observer.observe(document.querySelector(".toolbar") || container);
  }
  if (typeof viewport.addEventListener === "function") {
    viewport.addEventListener("change", scheduleDensity);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) scheduleDensity();
  });

  // On mobile, shortcuts scroll the whole document, not the date-column
  // scroller. Horizontal position stays unchanged while moving vertically.
  const originalScrollToEdge = window.scrollRosterToEdge;
  window.scrollRosterToEdge = function (edge) {
    if (!window.matchMedia("(max-width: 950px)").matches) {
      return originalScrollToEdge?.(edge);
    }
    const bottom = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight
    );
    window.scrollTo({
      top: edge === "bottom" ? bottom : 0,
      behavior: "smooth"
    });
  };

  updateLabel();
  scheduleDensity();
})();