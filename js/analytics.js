/* EquipTag QR — Restraint-First Inventory Breakdown & Care Tips
 * Replaces decorative 3D pie charts with scannable proportional stacked bars
 * and tabular breakdown rows suited to tablet Operate-mode reporting.
 */
(function (global) {
  "use strict";

  const { esc, formatMoney, daysSince } = global.EQ_UTILS || {};

  // Muted, daylight-readable archival chart palette
  const PALETTE = [
    "#0f5c4d", // Registry Teal
    "#2563eb", // Slate Blue
    "#b45309", // Safety Amber
    "#57534e", // Warm Stone
    "#0f766e", // Deep Cyan
    "#6d28d9", // Muted Indigo
    "#b91c1c", // Signal Red
    "#475569", // Cool Slate
    "#a16207", // Ochre
    "#64748b"  // Neutral Gray
  ];

  const CONDITION_COLORS = {
    Good: "#15803d",
    Fair: "#b45309",
    "Needs Repair": "#d97706",
    "For Disposal": "#b91c1c",
    Missing: "#991b1b"
  };

  function groupItems(items, mode, metric) {
    const map = new Map();
    for (const it of items || []) {
      let label = "General";
      if (mode === "condition") label = it.condition || "Good";
      else if (mode === "location") label = it.location || "Unassigned";
      else if (mode === "assignee") label = it.custodian || "Unassigned";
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

  function buildBreakdownHtml(slices, selectedIndex, metric, currencySymbol) {
    const total = slices.reduce((s, d) => s + d.weight, 0);
    const totalCount = slices.reduce((s, d) => s + d.count, 0);
    const totalValue = slices.reduce((s, d) => s + d.value, 0);

    if (!slices.length || total <= 0) {
      return `
        <div class="empty-state" style="padding:28px 16px;border-style:solid">
          <h3>No data to summarize</h3>
          <p style="margin-bottom:0">Add equipment items to see proportional breakdowns by category, condition, or location.</p>
        </div>
      `;
    }

    const active = selectedIndex >= 0 && selectedIndex < slices.length ? slices[selectedIndex] : null;
    const summaryLabel = active ? active.label : "All recorded equipment";
    const summaryValue = active
      ? metric === "value"
        ? formatMoney(active.value, currencySymbol)
        : `${active.count} item${active.count === 1 ? "" : "s"}`
      : metric === "value"
      ? formatMoney(totalValue, currencySymbol)
      : `${totalCount} item${totalCount === 1 ? "" : "s"}`;
    const summarySub = active
      ? `${((active.weight / total) * 100).toFixed(1)}% of total`
      : `${slices.length} group${slices.length === 1 ? "" : "s"}`;

    const stackBar = `
      <div class="stack-bar" role="img" aria-label="Proportional breakdown bar">
        ${slices
          .map((s, idx) => {
            const pct = (s.weight / total) * 100;
            const dim = selectedIndex >= 0 && selectedIndex !== idx ? "dim" : "";
            return `<button type="button" class="stack-seg ${dim}" data-slice="${idx}" style="width:${pct.toFixed(2)}%;background:${s.color}" title="${esc(s.label)}: ${pct.toFixed(1)}%" aria-label="${esc(s.label)}: ${pct.toFixed(1)}%"></button>`;
          })
          .join("")}
      </div>
    `;

    const rows = slices
      .map((s, idx) => {
        const pct = (s.weight / total) * 100;
        const isActive = idx === selectedIndex;
        const primaryNum =
          metric === "value"
            ? `<strong>${esc(formatMoney(s.value, currencySymbol))}</strong>`
            : `<strong>${s.count}</strong>`;
        const secondaryNum =
          metric === "value"
            ? `${s.count} item${s.count === 1 ? "" : "s"}`
            : esc(formatMoney(s.value, currencySymbol));

        return `
          <button type="button" class="bar-row ${isActive ? "active" : ""}" data-slice="${idx}">
            <span class="bar-swatch" style="background:${s.color}"></span>
            <span class="bar-label">${esc(s.label)}</span>
            <span class="bar-nums">${primaryNum} · ${secondaryNum} (${pct.toFixed(0)}%)</span>
            <span class="bar-track"><span class="bar-fill" style="display:block;width:${pct.toFixed(2)}%;background:${s.color}"></span></span>
          </button>
        `;
      })
      .join("");

    return `
      <div class="breakdown-summary">
        <div>
          <div style="font-size:0.78125rem;color:var(--ink-muted)">${esc(summaryLabel)}</div>
          <div class="breakdown-total">${esc(summaryValue)}</div>
        </div>
        <div style="font-size:0.8125rem;color:var(--ink-muted);font-variant-numeric:tabular-nums">${esc(summarySub)}</div>
      </div>
      ${stackBar}
      <div class="bar-list">${rows}</div>
    `;
  }

  function buildInventoryTips(items, settings) {
    const list = items || [];
    const tips = [];
    if (!list.length) {
      tips.push({
        level: "info",
        title: "Catalog your first piece of equipment",
        detail: "Add brand, model, serial number, purchase date, and price to generate a printable QR tag.",
        actionLabel: "Add equipment",
        action: "add"
      });
      return tips;
    }

    const unprinted = list.filter((i) => !i.tagPrinted);
    if (unprinted.length) {
      tips.push({
        level: "warn",
        title: `${unprinted.length} item${unprinted.length > 1 ? "s" : ""} without printed QR stickers`,
        detail: "Open Tags to print stickers for pending equipment so every unit can be scanned.",
        actionLabel: "Print tags",
        action: "tags-unprinted"
      });
    }

    const attn = list.filter((i) => ["Needs Repair", "Missing", "For Disposal"].includes(i.condition));
    if (attn.length) {
      tips.push({
        level: "danger",
        title: `${attn.length} item${attn.length > 1 ? "s" : ""} marked for attention`,
        detail: "Review units flagged Needs Repair, For Disposal, or Missing.",
        actionLabel: "View items",
        action: "filter-flagged"
      });
    }

    const noSerial = list.filter((i) => !String(i.serialNumber || "").trim());
    if (noSerial.length) {
      tips.push({
        level: "warn",
        title: `${noSerial.length} record${noSerial.length > 1 ? "s" : ""} missing a serial number`,
        detail: "Adding serial numbers prevents duplicates and speeds up warranty lookups.",
        actionLabel: "Review",
        action: "inventory"
      });
    }

    const noPrice = list.filter((i) => !(Number(i.price) > 0));
    if (noPrice.length) {
      tips.push({
        level: "info",
        title: `${noPrice.length} item${noPrice.length > 1 ? "s" : ""} missing a unit price`,
        detail: `Enter purchase prices so your Excel valuation total (${settings.currency || "PHP"}) stays accurate.`,
        actionLabel: "Review",
        action: "inventory"
      });
    }

    const stale = list.filter((i) => {
      const d = daysSince ? daysSince(i.lastCheckedAt) : null;
      return d === null || d >= 90;
    });
    if (stale.length) {
      tips.push({
        level: "info",
        title: `${stale.length} item${stale.length > 1 ? "s" : ""} due for verification`,
        detail: "Scan an item's tag and select Mark checked to log today's date.",
        actionLabel: "Scan QR",
        action: "scan"
      });
    }

    if (!tips.length) {
      const totalVal = list.reduce((s, i) => s + (Number(i.price) || 0), 0);
      tips.push({
        level: "good",
        title: "All records are complete and checked",
        detail: `${list.length} items valued at ${formatMoney(totalVal, settings.currencySymbol)} have serial numbers, prices, and printed QR stickers.`,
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
    buildBreakdownHtml,
    buildInventoryTips
  };
})(typeof window !== "undefined" ? window : globalThis);
