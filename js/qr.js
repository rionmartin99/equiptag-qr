/* EquipTag QR — Offline QR Generator, Sticker Sheet Renderer, PNG Exporter & Camera Scanner
 * Uses local vendor/qrcode-generator.js and native BarcodeDetector with vendor/jsqr.js fallback.
 */
(function (global) {
  "use strict";

  const { esc, formatDate, formatMoney, slugFilename, downloadBlob } = global.EQ_UTILS || {};

  function getQrFactory() {
    if (typeof global.qrcode === "function") return global.qrcode;
    throw new Error("Offline QR generator library is not loaded.");
  }

  function makeQrMatrix(payload, ecLevel = "M") {
    const qrcode = getQrFactory();
    const qr = qrcode(0, ecLevel);
    qr.addData(String(payload || "EQUIP:UNKNOWN"));
    qr.make();
    return qr;
  }

  function renderQrSvg(payload, opts = {}) {
    const size = opts.size || 160;
    const ecLevel = opts.ecLevel || "M";
    const quiet = opts.quiet !== undefined ? opts.quiet : 2;
    const fg = opts.fg || "#000000";
    const bg = opts.bg || "#ffffff";
    const qr = makeQrMatrix(payload, ecLevel);
    const count = qr.getModuleCount();
    const total = count + quiet * 2;
    let paths = "";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          paths += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR Code for ${esc ? esc(payload) : payload}"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${paths}" fill="${fg}"/></svg>`;
  }

  function drawQrToCanvas(ctx, payload, x, y, size, quiet = 2) {
    const qr = makeQrMatrix(payload, "M");
    const count = qr.getModuleCount();
    const total = count + quiet * 2;
    const cell = size / total;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = "#000000";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          const px = Math.floor(x + (c + quiet) * cell);
          const py = Math.floor(y + (r + quiet) * cell);
          const pw = Math.ceil(x + (c + quiet + 1) * cell) - px;
          const ph = Math.ceil(y + (r + quiet + 1) * cell) - py;
          ctx.fillRect(px, py, pw, ph);
        }
      }
    }
  }

  function buildTagCardHtml(item, settings, layout) {
    const f = settings.tagFields || {};
    const payload = global.EQ_DB.encodeQrPayload(item);
    const qrSize = layout === "small" ? 84 : layout === "thermal" ? 96 : layout === "large" ? 156 : 112;
    const qrSvg = renderQrSvg(payload, { size: qrSize, ecLevel: "M", quiet: 2 });
    const brandModel = [item.brand, item.model].filter(Boolean).join(" ").trim() || "Equipment";
    const metaLines = [];
    if (f.brandModel !== false) {
      metaLines.push(`<div class="tag-title">${esc(brandModel)}</div>`);
    }
    if (f.serialNumber !== false && item.serialNumber) {
      metaLines.push(`<div class="tag-line"><strong>S/N:</strong> ${esc(item.serialNumber)}</div>`);
    }
    if (f.location && item.location) {
      metaLines.push(`<div class="tag-line"><strong>Loc:</strong> ${esc(item.location)}</div>`);
    }
    if (f.custodian && item.custodian) {
      metaLines.push(`<div class="tag-line"><strong>Assigned:</strong> ${esc(item.custodian)}</div>`);
    }
    if (f.dateOfPurchase && item.dateOfPurchase) {
      metaLines.push(`<div class="tag-line"><strong>Purch:</strong> ${esc(formatDate(item.dateOfPurchase))}</div>`);
    }
    if (f.price && item.price > 0) {
      metaLines.push(`<div class="tag-line"><strong>Value:</strong> ${esc(formatMoney(item.price, settings.currencySymbol))}</div>`);
    }

    return `
      <div class="qr-tag qr-tag--${esc(layout || "medium")}">
        <div class="qr-tag-code">${qrSvg}</div>
        <div class="qr-tag-info">
          ${f.schoolName !== false ? `<div class="tag-school">${esc(settings.schoolName || "School Property Office")}</div>` : ""}
          <div class="tag-asset">${esc(item.assetTag)}</div>
          ${metaLines.join("")}
        </div>
      </div>
    `;
  }

  function wrapText(ctx, text, maxWidth, maxLines = 2) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const next = current + " " + words[i];
      if (ctx.measureText(next).width <= maxWidth) {
        current = next;
      } else {
        lines.push(current);
        current = words[i];
        if (lines.length === maxLines - 1) break;
      }
    }
    lines.push(current);
    if (lines.length > maxLines) lines.length = maxLines;
    // Truncate last line with ellipsis if overflowing
    let last = lines[lines.length - 1];
    while (last.length > 3 && ctx.measureText(last).width > maxWidth) {
      last = last.slice(0, -4) + "...";
    }
    lines[lines.length - 1] = last;
    return lines;
  }

  function downloadTagPng(item, settings) {
    const W = 900;
    const H = 480;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // Crisp white sticker background + clean dark border
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#18181b";
    ctx.lineWidth = 8;
    ctx.strokeRect(14, 14, W - 28, H - 28);

    // Top archival charcoal header bar (matches app icon & physical school labels)
    ctx.fillStyle = "#18181b";
    ctx.fillRect(18, 18, W - 36, 72);

    ctx.fillStyle = "#f9f9f6";
    ctx.font = "bold 26px system-ui, -apple-system, sans-serif";
    ctx.textBaseline = "middle";
    const school = (settings.schoolName || "SCHOOL PROPERTY OFFICE").toUpperCase();
    ctx.fillText(school.slice(0, 38), 44, 55);

    // Right side asset tag id
    ctx.fillStyle = "#e4e4e7";
    ctx.font = "bold 24px ui-monospace, monospace";
    const tagW = ctx.measureText(item.assetTag).width;
    ctx.fillText(item.assetTag, W - 44 - tagW, 55);

    // QR Code left side
    const payload = global.EQ_DB.encodeQrPayload(item);
    drawQrToCanvas(ctx, payload, 44, 118, 310, 2);

    // Subtle caption below QR
    ctx.fillStyle = "#4b5563";
    ctx.font = "600 18px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("SCAN TO VIEW DETAILS", 199, 446);
    ctx.textAlign = "left";

    // Equipment metadata right side
    const rx = 392;
    const maxW = W - rx - 44;
    let cy = 148;

    const brandModel = [item.brand, item.model].filter(Boolean).join(" ").trim() || "Equipment";
    ctx.fillStyle = "#111827";
    ctx.font = "bold 36px system-ui, -apple-system, sans-serif";
    const titleLines = wrapText(ctx, brandModel, maxW, 2);
    for (const line of titleLines) {
      ctx.fillText(line, rx, cy);
      cy += 42;
    }

    cy += 10;
    ctx.strokeStyle = "#d1d5db";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rx, cy);
    ctx.lineTo(W - 44, cy);
    ctx.stroke();
    cy += 34;

    const drawField = (label, val) => {
      if (!val || cy > 432) return;
      ctx.fillStyle = "#6b7280";
      ctx.font = "bold 20px system-ui, -apple-system, sans-serif";
      ctx.fillText(label.toUpperCase(), rx, cy);
      ctx.fillStyle = "#111827";
      ctx.font = "600 24px system-ui, -apple-system, sans-serif";
      const lines = wrapText(ctx, val, maxW, 1);
      ctx.fillText(lines[0] || "", rx, cy + 28);
      cy += 64;
    };

    drawField("Serial Number", item.serialNumber || "N/A");
    if (item.custodian && settings.tagFields && settings.tagFields.custodian !== false) {
      drawField("Assigned To", item.custodian);
    }
    if (item.location) drawField("Location / Room", item.location);
    if (item.dateOfPurchase) drawField("Date Purchased", formatDate(item.dateOfPurchase));
    if (settings.tagFields && settings.tagFields.price && item.price > 0) {
      drawField("Unit Price", formatMoney(item.price, settings.currencySymbol));
    }

    canvas.toBlob((blob) => {
      if (blob) {
        downloadBlob(blob, `${slugFilename(item.assetTag)}_QR_Tag.png`);
      }
    }, "image/png");
  }

  // Camera Scanner Controller (BarcodeDetector + jsQR fallback)
  function createScanner(options) {
    const videoEl = options.videoEl;
    const onDetect = options.onDetect;
    const onStatus = options.onStatus || (() => {});
    const onError = options.onError || (() => {});

    let stream = null;
    let timer = null;
    let running = false;
    let busy = false;
    let facingMode = "environment";
    let torchOn = false;
    let detector = null;
    let lastCode = "";
    let lastTime = 0;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    if ("BarcodeDetector" in global) {
      try {
        detector = new global.BarcodeDetector({ formats: ["qr_code"] });
      } catch (_) {
        detector = null;
      }
    }

    async function start() {
      stop();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        onError("Camera API unavailable on this browser. Use Scan from Photo or Manual Lookup below.");
        return false;
      }
      onStatus("Starting camera...");
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        });
        videoEl.srcObject = stream;
        videoEl.setAttribute("playsinline", "true");
        await videoEl.play();
        running = true;
        torchOn = false;
        onStatus(detector ? "Ready — point camera at QR tag" : "Ready (offline decoder) — point at QR tag");
        loop();
        return true;
      } catch (err) {
        const msg =
          err && err.name === "NotAllowedError"
            ? "Camera permission blocked. Allow camera access or use Scan from Photo below."
            : err && err.name === "NotFoundError"
            ? "No camera detected on this device. Use Scan from Photo or Manual Lookup."
            : "Could not start camera. Ensure the app is opened over HTTPS or localhost.";
        onError(msg);
        return false;
      }
    }

    function loop() {
      if (!running) return;
      timer = setTimeout(async () => {
        if (!running) return;
        if (!busy && videoEl.readyState >= 2) {
          busy = true;
          try {
            const code = await detectFromSource(videoEl, videoEl.videoWidth, videoEl.videoHeight);
            if (code) {
              const now = Date.now();
              if (code !== lastCode || now - lastTime > 2200) {
                lastCode = code;
                lastTime = now;
                onDetect(code);
              }
            }
          } catch (_) {}
          busy = false;
        }
        loop();
      }, 150);
    }

    async function detectFromSource(source, w, h) {
      if (!w || !h) return null;
      if (detector) {
        try {
          const hits = await detector.detect(source);
          if (hits && hits.length && hits[0].rawValue) {
            return String(hits[0].rawValue).trim();
          }
        } catch (_) {}
      }
      if (typeof global.jsQR === "function") {
        const maxSide = 720;
        const scale = Math.min(1, maxSide / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        canvas.width = cw;
        canvas.height = ch;
        ctx.drawImage(source, 0, 0, cw, ch);
        const imgData = ctx.getImageData(0, 0, cw, ch);
        const res = global.jsQR(imgData.data, cw, ch, {
          inversionAttempts: "attemptBoth"
        });
        if (res && res.data) {
          return String(res.data).trim();
        }
      }
      return null;
    }

    async function decodeImageFile(file) {
      if (!file) throw new Error("No photo selected.");
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error("Could not read image."));
        r.readAsDataURL(file);
      });
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error("Could not decode image."));
        im.src = dataUrl;
      });
      return detectFromSource(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
    }

    function stop() {
      running = false;
      busy = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (stream) {
        stream.getTracks().forEach((t) => {
          try { t.stop(); } catch (_) {}
        });
        stream = null;
      }
      if (videoEl) {
        videoEl.srcObject = null;
      }
      torchOn = false;
    }

    async function switchCamera() {
      facingMode = facingMode === "environment" ? "user" : "environment";
      if (running) await start();
      return facingMode;
    }

    function hasTorch() {
      if (!stream) return false;
      const track = stream.getVideoTracks()[0];
      if (!track || typeof track.getCapabilities !== "function") return false;
      const caps = track.getCapabilities();
      return Boolean(caps && caps.torch);
    }

    async function toggleTorch() {
      if (!stream) return false;
      const track = stream.getVideoTracks()[0];
      if (!track || typeof track.applyConstraints !== "function") return false;
      torchOn = !torchOn;
      try {
        await track.applyConstraints({ advanced: [{ torch: torchOn }] });
        return torchOn;
      } catch (_) {
        torchOn = false;
        return false;
      }
    }

    return {
      start,
      stop,
      switchCamera,
      hasTorch,
      toggleTorch,
      decodeImageFile,
      isRunning: () => running
    };
  }

  global.EQ_QR = {
    makeQrMatrix,
    renderQrSvg,
    drawQrToCanvas,
    buildTagCardHtml,
    downloadTagPng,
    createScanner
  };
})(typeof window !== "undefined" ? window : globalThis);
