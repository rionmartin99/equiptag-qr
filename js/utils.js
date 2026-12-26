/* EquipTag QR — Shared Utilities, Web Audio SFX, Photo Compression & Hold-to-Confirm
 * Adapted from System Guidebook Ch. 03, 06, 11, 13
 */
(function (global) {
  "use strict";

  const SETTINGS_KEY = "equiptag_v1_settings";
  const DEFAULT_SETTINGS = {
    schoolName: "School Property Office",
    assetPrefix: "EQ",
    currency: "PHP",
    currencySymbol: "₱",
    sfxEnabled: true,
    viewMode: "grid", // "grid" | "table"
    tagLayout: "medium", // "large" | "medium" | "small" | "thermal"
    tagFields: {
      schoolName: true,
      brandModel: true,
      serialNumber: true,
      location: true,
      custodian: true,
      dateOfPurchase: false,
      price: false
    }
  };

  const CURRENCY_MAP = {
    PHP: "₱",
    USD: "$",
    EUR: "€",
    GBP: "£",
    JPY: "¥",
    SGD: "S$"
  };

  function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return cloneSettings(DEFAULT_SETTINGS);
      const parsed = JSON.parse(raw);
      return {
        ...cloneSettings(DEFAULT_SETTINGS),
        ...parsed,
        tagFields: {
          ...DEFAULT_SETTINGS.tagFields,
          ...(parsed.tagFields || {})
        }
      };
    } catch (_) {
      return cloneSettings(DEFAULT_SETTINGS);
    }
  }

  function cloneSettings(s) {
    return { ...s, tagFields: { ...(s.tagFields || {}) } };
  }

  function saveSettings(settings) {
    const merged = {
      ...cloneSettings(DEFAULT_SETTINGS),
      ...settings,
      currencySymbol: CURRENCY_MAP[settings.currency] || settings.currencySymbol || "₱",
      tagFields: {
        ...DEFAULT_SETTINGS.tagFields,
        ...(settings.tagFields || {})
      }
    };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
    } catch (err) {
      console.warn("Settings save failed:", err);
    }
    return merged;
  }

  function parsePrice(val) {
    if (typeof val === "number") return Number.isFinite(val) ? Math.max(0, val) : 0;
    const cleaned = String(val == null ? "" : val).replace(/[^0-9.\-]/g, "");
    const n = parseFloat(cleaned);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
  }

  function formatMoney(num, currencySymbol) {
    const sym = currencySymbol || "₱";
    const n = Number.isFinite(Number(num)) ? Number(num) : 0;
    return (
      sym +
      n.toLocaleString("en-US", {
        minimumFractionDigits: n % 1 === 0 ? 0 : 2,
        maximumFractionDigits: 2
      })
    );
  }

  function formatMoneyExact(num, currencySymbol) {
    const sym = currencySymbol || "₱";
    const n = Number.isFinite(Number(num)) ? Number(num) : 0;
    return (
      sym +
      n.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })
    );
  }

  function formatDate(iso) {
    if (!iso) return "—";
    const s = String(iso).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return s;
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (Number.isNaN(dt.getTime())) return s;
    return dt.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric"
    });
  }

  function formatDateTime(iso) {
    if (!iso) return "—";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    return dt.toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  }

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function daysSince(iso) {
    if (!iso) return null;
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return null;
    return Math.floor((Date.now() - dt.getTime()) / 86400000);
  }

  function normalizeSerial(s) {
    return String(s == null ? "" : s).trim().toUpperCase();
  }

  function slugFilename(name) {
    return String(name || "export")
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "export";
  }

  // Zero-asset Web Audio API synthesizer (Guidebook Ch. 03)
  const SFX = (function () {
    let ctx = null;
    let enabled = true;

    function ensureCtx() {
      if (!ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (AudioCtx) {
          try {
            ctx = new AudioCtx();
          } catch (_) {
            return null;
          }
        }
      }
      if (ctx && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function unlock() {
      ensureCtx();
    }

    function tone(freq, delay, dur, type, vol, endFreq) {
      if (!enabled) return;
      const ac = ensureCtx();
      if (!ac) return;
      try {
        const t0 = ac.currentTime + (delay || 0);
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = type || "triangle";
        osc.frequency.setValueAtTime(freq, t0);
        if (endFreq && endFreq !== freq) {
          osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
        }
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(vol || 0.06, t0 + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      } catch (_) {}
    }

    if (typeof document !== "undefined") {
      const onceUnlock = () => {
        unlock();
        document.removeEventListener("pointerdown", onceUnlock);
      };
      document.addEventListener("pointerdown", onceUnlock, { passive: true });
    }

    return {
      setEnabled(v) {
        enabled = Boolean(v);
      },
      isEnabled() {
        return enabled;
      },
      tap() {
        tone(520, 0, 0.05, "triangle", 0.045, 620);
      },
      toggle(on) {
        if (on) {
          tone(480, 0, 0.06, "triangle", 0.05);
          tone(680, 0.05, 0.08, "triangle", 0.05);
        } else {
          tone(580, 0, 0.06, "triangle", 0.05);
          tone(400, 0.05, 0.08, "triangle", 0.05);
        }
      },
      save() {
        tone(523.25, 0, 0.09, "triangle", 0.06);
        tone(659.25, 0.07, 0.09, "triangle", 0.06);
        tone(783.99, 0.14, 0.16, "triangle", 0.07);
      },
      scanOk() {
        tone(880, 0, 0.08, "sine", 0.075);
        tone(1174.66, 0.06, 0.14, "sine", 0.08);
      },
      warn() {
        tone(392, 0, 0.1, "triangle", 0.06, 330);
      },
      error() {
        tone(280, 0, 0.12, "sawtooth", 0.035, 220);
        tone(210, 0.1, 0.16, "triangle", 0.045, 175);
      }
    };
  })();

  // Client-side Canvas JPEG compression loop (Guidebook Ch. 06: 540->340px, quality 0.68->0.40, <=125 KB)
  function compressImageFile(file, maxBytes = 125 * 1024) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error("No image selected."));
      if (!file.type || !file.type.startsWith("image/")) {
        return reject(new Error("Please pick a valid image file."));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Failed to read image."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Could not decode image."));
        img.onload = () => {
          const widths = [540, 460, 400, 340];
          const qualities = [0.68, 0.58, 0.48, 0.4];
          let best = "";
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");

          for (const maxW of widths) {
            const scale = Math.min(1, maxW / img.width);
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            canvas.width = w;
            canvas.height = h;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);

            for (const q of qualities) {
              const dataUrl = canvas.toDataURL("image/jpeg", q);
              best = dataUrl;
              const approxBytes = Math.round((dataUrl.length * 3) / 4);
              if (approxBytes <= maxBytes) {
                resolve(dataUrl);
                return;
              }
            }
          }
          resolve(best);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // Hold-to-Confirm pointer button (Guidebook Ch. 11: 1.5s linear fill safety pattern)
  function bindHoldToConfirm(btn, onConfirm, durationMs = 1500) {
    if (!btn) return;
    let timer = null;
    const cancel = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      btn.classList.remove("holding");
      btn.style.removeProperty("--hold-ms");
    };
    btn.addEventListener("pointerdown", (e) => {
      if (btn.disabled || (e.button !== undefined && e.button !== 0)) return;
      cancel();
      btn.style.setProperty("--hold-ms", durationMs + "ms");
      void btn.offsetWidth;
      btn.classList.add("holding");
      timer = setTimeout(() => {
        cancel();
        onConfirm();
      }, durationMs);
    });
    ["pointerup", "pointerleave", "pointercancel", "blur"].forEach((ev) => {
      btn.addEventListener(ev, cancel);
    });
  }

  function showToast(message, type = "info", duration = 2900) {
    const host = document.getElementById("toastHost");
    if (!host) return;
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.textContent = message;
    host.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));
    setTimeout(() => {
      el.classList.remove("show");
      setTimeout(() => el.remove(), 260);
    }, duration);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function debounce(fn, wait = 180) {
    let t = null;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  global.EQ_UTILS = {
    SETTINGS_KEY,
    DEFAULT_SETTINGS,
    CURRENCY_MAP,
    esc,
    loadSettings,
    saveSettings,
    parsePrice,
    formatMoney,
    formatMoneyExact,
    formatDate,
    formatDateTime,
    todayISO,
    daysSince,
    normalizeSerial,
    slugFilename,
    SFX,
    compressImageFile,
    bindHoldToConfirm,
    showToast,
    downloadBlob,
    debounce
  };
})(typeof window !== "undefined" ? window : globalThis);
