/* EquipTag QR — Extruded 3D SVG Pie Chart & Inventory Care Tips Engine
 * Direct port of System Guidebook Ch. 07: Painter's depth sorting, specular gradients,
 * interactive tap-to-elevate slices, zero charting library overhead.
 */
(function (global) {
  "use strict";

  const { esc, formatMoney, daysSince } = global.EQ_UTILS || {};

  const PALETTE = [
    "#8c4bff", // Electric Violet
    "#2ee891", // Signal Mint
    "#ffd343", // Radiant Gold
    "#ff6b86", // Coral Alert
    "#38bdf8", // Sky Cyan
    "#ffbe55", // Warm Amber
    "#a78bfa", // Soft Iris
    "#34d399", // Emerald
    "#fb7185", // Rose
    "#94a3b8"  // Slate
  ];

  const CONDITION_COLORS = {
    Good: "#2ee891",
    Fair: "#ffd343",
    "Needs Repair": "#ffbe55",
    "For Disposal": "#ff6b86",
    Missing: "#f43f5e"
  };

  function shadeHex(hex, factor) {
    const clean = String(hex || "#8c4bff").replace("#", "");
    const num = parseInt(clean.length === 3
      ? clean.split("").map((c) => c + c).join("")
      : clean, 16);
    const r = Math.min(255, Math.max(0, Math.round(((num >> 16) & 255) * factor)));
    const g = Math.min(255, Math.max(0, Math.round(((num >> 8) & 255) * factor)));
    const b = Math.min(255, Math.max(0, Math.round((num & 255) * factor)));
    return `rgb(${r},${g},${b})`;
  }

  function groupItems(items, mode, metric) {
    const map = new Map();
    for (const it of items || []) {
      let label = "General";
      if (mode === "condition") label = it.condition || "Good";
      else if (mode === "location") label = it.location || "Unassigned";
      else label = it.category || "General";

      const prev = map.get(label) || { label, count: 0, value: 0 };
      prev.count += 1;
      prev.value += Number(it.price) || 0;
      map.set(label, prev);
    }

    let list = Array.from(map.values()).map((d) => ({
      ...d,
      weight: metric === "value" ? d.value : d.count
    }));
    list = list.filter((d) => d.weight > 0);
    list.sort((a, b) => b.weight - a.weight);

    // Keep chart readable: collapse overflow beyond 7 into "Other"
    if (list.length > 8) {
      const top = list.slice(0, 7);
      const rest = list.slice(7);
      top.push({
        label: "Other",
        count: rest.reduce((s, r) => s + r.count, 0),
        value: rest.reduce((s, r) => s + r.value, 0),
        weight: rest.reduce((s, r) => s + r.weight, 0)
      });
      list = top;
    }

    return list.map((d, i) => ({
      ...d,
      color:
        mode === "condition"
          ? CONDITION_COLORS[d.label] || PALETTE[i % PALETTE.length]
          : PALETTE[i % PALETTE.length]
    }));
  }

  function build3DPieSVG(slices, selectedIndex = -1, idPrefix = "eqpie") {
    const W = 320;
    const H = 200;
    const cx = 160;
    const cy = 92;
    const rx = 112;
    const ry = 56;
    const depth = 28;
    const total = slices.reduce((s, d) => s + d.weight, 0);

    if (!slices.length || total <= 0) {
      return `
        <svg viewBox="0 0 ${W} ${H}" class="pie3d-svg" role="img" aria-label="No data chart">
          <ellipse cx="${cx}" cy="${cy + depth + 6}" rx="${rx}" ry="${ry}" fill="rgba(0,0,0,0.28)"/>
          <ellipse cx="${cx}" cy="${cy + depth}" rx="${rx}" ry="${ry}" fill="#1a1252"/>
          <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#261b6f" stroke="rgba(185,177,226,0.25)" stroke-width="1.5"/>
          <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="#b9b1e2" font-size="13" font-weight="600">No items yet</text>
        </svg>
      `;
    }

    const defs = [];
    const wallParts = [];
    const topParts = [];

    let angle = -Math.PI / 2;
    const computed = slices.map((d, i) => {
      const span = (d.weight / total) * Math.PI * 2;
      const start = angle;
      const end = angle + span;
      angle = end;
      const mid = (start + end) / 2;
      const active = i === selectedIndex;
      const ox = active ? Math.cos(mid) * 8 : 0;
      const oy = active ? Math.sin(mid) * 5 - 7 : 0;

      const gradId = `${idPrefix}_g_${i}`;
      defs.push(
        `<linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
           <stop offset="0%" stop-color="${shadeHex(d.color, 1.24)}"/>
           <stop offset="55%" stop-color="${d.color}"/>
           <stop offset="100%" stop-color="${shadeHex(d.color, 0.78)}"/>
         </linearGradient>`
      );

      return { ...d, i, start, end, mid, active, ox, oy, gradId };
    });

    const isFull = computed.length === 1;

    // Front-facing curved outer wall strips sorted back-to-front by z = sin(theta)
    const step = 0.08;
    for (const s of computed) {
      const wallFill = shadeHex(s.color, 0.58);
      const cutFill = shadeHex(s.color, 0.48);

      for (let a = s.start; a < s.end; a += step) {
        const a2 = Math.min(a + step + 0.005, s.end);
        const am = (a + a2) / 2;
        if (Math.sin(am) > -0.06) {
          const x1 = cx + s.ox + Math.cos(a) * rx;
          const y1 = cy + s.oy + Math.sin(a) * ry;
          const x2 = cx + s.ox + Math.cos(a2) * rx;
          const y2 = cy + s.oy + Math.sin(a2) * ry;
          const z = Math.sin(am) + (s.active ? 0.25 : 0);
          wallParts.push({
            z,
            svg: `<path data-slice="${s.i}" d="M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)} L${x2.toFixed(1)},${(y2 + depth).toFixed(1)} L${x1.toFixed(1)},${(y1 + depth).toFixed(1)} Z" fill="${wallFill}" stroke="${wallFill}" stroke-width="0.6" style="cursor:pointer"/>`
          });
        }
      }

      // Radial cut walls for non-full slices
      if (!isFull) {
        [s.start, s.end].forEach((edge) => {
          const ex = cx + s.ox + Math.cos(edge) * rx;
          const ey = cy + s.oy + Math.sin(edge) * ry;
          const z = Math.sin(edge) * 0.5 - 0.1 + (s.active ? 0.2 : 0);
          wallParts.push({
            z,
            svg: `<path data-slice="${s.i}" d="M${(cx + s.ox).toFixed(1)},${(cy + s.oy).toFixed(1)} L${ex.toFixed(1)},${ey.toFixed(1)} L${ex.toFixed(1)},${(ey + depth).toFixed(1)} L${(cx + s.ox).toFixed(1)},${(cy + s.oy + depth).toFixed(1)} Z" fill="${cutFill}" style="cursor:pointer"/>`
          });
        });
      }

      // Top face
      const stroke = s.active ? "#ffd343" : "rgba(11,7,47,0.45)";
      const strokeW = s.active ? 2.4 : 1;
      if (isFull) {
        topParts.push(
          `<ellipse data-slice="${s.i}" cx="${(cx + s.ox).toFixed(1)}" cy="${(cy + s.oy).toFixed(1)}" rx="${rx}" ry="${ry}" fill="url(#${s.gradId})" stroke="${stroke}" stroke-width="${strokeW}" style="cursor:pointer"/>`
        );
      } else {
        const x1 = cx + s.ox + Math.cos(s.start) * rx;
        const y1 = cy + s.oy + Math.sin(s.start) * ry;
        const x2 = cx + s.ox + Math.cos(s.end) * rx;
        const y2 = cy + s.oy + Math.sin(s.end) * ry;
        const largeArc = s.end - s.start > Math.PI ? 1 : 0;
        topParts.push(
          `<path data-slice="${s.i}" d="M${(cx + s.ox).toFixed(1)},${(cy + s.oy).toFixed(1)} L${x1.toFixed(1)},${y1.toFixed(1)} A${rx},${ry} 0 ${largeArc},1 ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="url(#${s.gradId})" stroke="${stroke}" stroke-width="${strokeW}" stroke-linejoin="round" style="cursor:pointer"/>`
        );
      }
    }

    wallParts.sort((a, b) => a.z - b.z);

    return `
      <svg viewBox="0 0 ${W} ${H}" class="pie3d-svg" role="img" aria-label="3D inventory breakdown chart">
        <defs>${defs.join("")}</defs>
        <ellipse cx="${cx}" cy="${cy + depth + 10}" rx="${rx + 4}" ry="${ry + 3}" fill="rgba(0,0,0,0.34)"/>
        ${wallParts.map((p) => p.svg).join("")}
        ${topParts.join("")}
      </svg>
    `;
  }

  function buildInventoryTips(items, settings) {
    const list = items || [];
    const tips = [];
    if (!list.length) {
      tips.push({
        level: "info",
        title: "Start cataloging your equipment",
        detail: "Tap + Add Equipment to register your first item and generate its printable QR sticker.",
        actionLabel: "Add Item",
        action: "add"
      });
      return tips;
    }

    const unprinted = list.filter((i) => !i.tagPrinted);
    if (unprinted.length) {
      tips.push({
        level: "warn",
        title: `${unprinted.length} item${unprinted.length > 1 ? "s" : ""} still need QR stickers`,
        detail: "Open Tags to batch-print stickers for every unprinted unit and keep your inventory scannable.",
        actionLabel: "Print Tags",
        action: "tags-unprinted"
      });
    }

    const attn = list.filter((i) => ["Needs Repair", "Missing", "For Disposal"].includes(i.condition));
    if (attn.length) {
      tips.push({
        level: "danger",
        title: `${attn.length} item${attn.length > 1 ? "s" : ""} flagged for attention`,
        detail: "Review equipment marked Needs Repair, For Disposal, or Missing to keep school records accurate.",
        actionLabel: "View Flagged",
        action: "filter-flagged"
      });
    }

    const noSerial = list.filter((i) => !String(i.serialNumber || "").trim());
    if (noSerial.length) {
      tips.push({
        level: "warn",
        title: `${noSerial.length} record${noSerial.length > 1 ? "s" : ""} missing a serial number`,
        detail: "Adding serial numbers improves warranty claims, audit verification, and duplicate checks.",
        actionLabel: "Review",
        action: "inventory"
      });
    }

    const noPrice = list.filter((i) => !(Number(i.price) > 0));
    if (noPrice.length) {
      tips.push({
        level: "info",
        title: `${noPrice.length} item${noPrice.length > 1 ? "s" : ""} have no recorded price`,
        detail: `Fill in unit costs so your Excel valuation total (${settings.currency || "PHP"}) stays complete.`,
        actionLabel: "Inventory",
        action: "inventory"
      });
    }

    const stale = list.filter((i) => {
      const d = daysSince ? daysSince(i.lastCheckedAt) : null;
      return d === null || d >= 90;
    });
    if (stale.length && stale.length <= list.length) {
      tips.push({
        level: "info",
        title: `${stale.length} item${stale.length > 1 ? "s" : ""} due for QR spot-check`,
        detail: "Scan equipment tags periodically — tapping Mark Checked logs today's verification date.",
        actionLabel: "Scan QR",
        action: "scan"
      });
    }

    if (!tips.length) {
      const totalVal = list.reduce((s, i) => s + (Number(i.price) || 0), 0);
      tips.push({
        level: "good",
        title: "Your inventory is in top shape!",
        detail: `All ${list.length} items (${formatMoney(totalVal, settings.currencySymbol)}) have serials, prices, printed QR tags, and recent checks.`,
        actionLabel: "Export Excel",
        action: "export"
      });
    }

    return tips.slice(0, 4);
  }

  global.EQ_ANALYTICS = {
    PALETTE,
    CONDITION_COLORS,
    groupItems,
    build3DPieSVG,
    buildInventoryTips
  };
})(typeof window !== "undefined" ? window : globalThis);
