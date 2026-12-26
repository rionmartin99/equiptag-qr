/* EquipTag QR — Expirable Test Mode Guard (3-Day Trial)
 *
 * How to control:
 * - Set `enabled: false` when ready to ship the permanent/unlocked version.
 * - `mode: "fixed"` locks the app for everyone at `startIso + durationDays`
 *   (best when sharing a live preview link for a fixed 3-day test).
 * - `mode: "first-open"` starts the countdown the first time each device opens it.
 *
 * Honest client-side note: Because this app is 100% offline with no server,
 * `maxSeenMs` blocks casual clock rollbacks, but a determined user who clears
 * browser storage AND sets their device clock back offline could reset a local timer.
 * For tamper-proof licensing, check expiry against a remote server timestamp.
 */
(function (global) {
  "use strict";

  const TRIAL_CONFIG = {
    enabled: true,
    mode: "fixed", // "fixed" | "first-open"
    startIso: "2026-12-26T19:07:00+08:00",
    durationDays: 3,
    storageKey: "equiptag_v1_trial_meta",
    contactLabel: "Robotics and Innovations-Oriented Nexus"
  };

  const MS_PER_HOUR = 3600000;
  const MS_PER_DAY = 86400000;

  function readMeta() {
    try {
      const raw = localStorage.getItem(TRIAL_CONFIG.storageKey);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function writeMeta(meta) {
    try {
      localStorage.setItem(TRIAL_CONFIG.storageKey, JSON.stringify(meta));
    } catch (_) {}
  }

  function getStatus(nowOverride) {
    if (!TRIAL_CONFIG.enabled) {
      return {
        enabled: false,
        expired: false,
        remainingMs: Infinity,
        expiresAtMs: null,
        label: "",
        detail: "",
        tone: "normal"
      };
    }

    const meta = readMeta();
    const realNow = typeof nowOverride === "number" ? nowOverride : Date.now();
    // Anti-rollback guard: never let the clock jump backward earlier than maxSeenMs
    const effectiveNow = Math.max(realNow, Number(meta.maxSeenMs) || 0);

    let startMs;
    if (TRIAL_CONFIG.mode === "first-open") {
      startMs = Number(meta.firstOpenMs) || effectiveNow;
      if (!meta.firstOpenMs) {
        meta.firstOpenMs = startMs;
      }
    } else {
      const parsed = Date.parse(TRIAL_CONFIG.startIso);
      startMs = Number.isFinite(parsed) ? parsed : effectiveNow;
    }

    meta.maxSeenMs = effectiveNow;
    writeMeta(meta);

    const expiresAtMs = startMs + TRIAL_CONFIG.durationDays * MS_PER_DAY;
    const remainingMs = Math.max(0, expiresAtMs - effectiveNow);
    const expired = remainingMs <= 0;

    let label = "";
    let tone = "normal";
    if (expired) {
      label = "Expired";
      tone = "expired";
    } else if (remainingMs <= MS_PER_DAY) {
      const hrs = Math.max(1, Math.ceil(remainingMs / MS_PER_HOUR));
      label = hrs <= 24 ? `${hrs}h left` : "1d left";
      tone = "warn";
    } else {
      const days = Math.ceil(remainingMs / MS_PER_DAY);
      label = `${days}d left`;
      tone = "normal";
    }

    const expDate = new Date(expiresAtMs);
    const formattedEnd = expDate.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });

    const detail = expired
      ? `Test mode ended on ${formattedEnd}.`
      : `Test mode ends ${formattedEnd}.`;

    return {
      enabled: true,
      expired,
      remainingMs,
      expiresAtMs,
      label,
      detail,
      formattedEnd,
      tone
    };
  }

  function applyPills(status) {
    document.querySelectorAll("[data-trial-pill]").forEach((pill) => {
      if (!status.enabled) {
        pill.hidden = true;
        return;
      }
      pill.hidden = false;
      pill.textContent = status.label;
      pill.title = status.detail;
      pill.classList.remove("is-warn", "is-expired");
      if (status.tone === "warn") pill.classList.add("is-warn");
      if (status.tone === "expired") pill.classList.add("is-expired");
    });
  }

  function showExpiredLock(status) {
    const shell = document.querySelector(".app-shell");
    const backdrop = document.getElementById("sheetBackdrop");
    const overlay = document.getElementById("trialExpiredOverlay");
    const desc = document.getElementById("trialExpiredDesc");
    const metaEl = document.getElementById("trialExpiredMeta");

    if (shell) {
      shell.setAttribute("inert", "");
      shell.setAttribute("aria-hidden", "true");
    }
    if (backdrop) backdrop.hidden = true;
    if (desc) {
      desc.textContent = `The ${TRIAL_CONFIG.durationDays}-day test period ended on ${status.formattedEnd}. This preview copy is now disabled, and any equipment records saved on this device remain intact.`;
    }
    if (metaEl) {
      metaEl.textContent = `To enable the full version, contact ${TRIAL_CONFIG.contactLabel}.`;
    }
    if (overlay) {
      overlay.hidden = false;
      document.body.classList.add("is-trial-expired");
    }
  }

  function enforce() {
    const status = getStatus();
    applyPills(status);
    if (status.expired) {
      showExpiredLock(status);
    }
    return status;
  }

  let intervalId = null;
  function init() {
    if (typeof document === "undefined") return;
    const status = enforce();

    // Tapping a subtle pill reveals exact end date/time
    document.querySelectorAll("[data-trial-pill]").forEach((pill) => {
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        const latest = getStatus();
        if (global.EQ_UTILS && typeof global.EQ_UTILS.showToast === "function") {
          global.EQ_UTILS.showToast(latest.detail, latest.tone === "warn" ? "warn" : "info", 3200);
        }
      });
    });

    if (!status.enabled || status.expired) return;

    // Lightweight 60s refresh + wake/focus re-checks (no battery drain)
    if (intervalId) clearInterval(intervalId);
    intervalId = setInterval(() => {
      const s = enforce();
      if (s.expired && intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }, 60000);

    const recheck = () => {
      const s = enforce();
      if (s.expired && intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) recheck();
    });
    window.addEventListener("focus", recheck);
  }

  global.EQ_TRIAL = {
    TRIAL_CONFIG,
    getStatus,
    enforce,
    init
  };

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
