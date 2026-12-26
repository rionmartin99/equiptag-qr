/* EquipTag QR — Offline MS Excel (.xlsx), CSV & JSON Export/Import Engine
 * Uses local vendor/xlsx.full.min.js (SheetJS Community Edition) — zero network dependency.
 */
(function (global) {
  "use strict";

  const { todayISO, slugFilename, parsePrice, downloadBlob } = global.EQ_UTILS || {};

  function getXLSX() {
    if (global.XLSX) return global.XLSX;
    throw new Error("Offline Excel library (SheetJS) is not loaded.");
  }

  function groupTotals(items, keyFn, fallback) {
    const map = new Map();
    for (const it of items) {
      const k = String(keyFn(it) || "").trim() || fallback;
      const prev = map.get(k) || { label: k, count: 0, value: 0 };
      prev.count += 1;
      prev.value += Number(it.price) || 0;
      map.set(k, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.value - a.value || b.count - a.count);
  }

  function buildWorkbook(items, settings = {}) {
    const XLSX = getXLSX();
    const list = Array.isArray(items) ? items : [];
    const school = settings.schoolName || "School Property Office";
    const currency = settings.currency || "PHP";
    const sym = settings.currencySymbol || "₱";

    // Sheet 1: Equipment Inventory
    const headers = [
      "Asset Tag ID",
      "Brand",
      "Model",
      "Serial Number",
      "Category",
      "Location / Room",
      "Assigned To",
      "Date of Purchase",
      `Price (${currency})`,
      "Condition",
      "Tag Printed",
      "Last Checked",
      "Notes",
      "Updated At"
    ];

    const rows = [headers];
    for (const it of list) {
      rows.push([
        it.assetTag || "",
        it.brand || "",
        it.model || "",
        it.serialNumber || "",
        it.category || "General",
        it.location || "",
        it.custodian || "",
        it.dateOfPurchase || "",
        Number(it.price) || 0,
        it.condition || "Good",
        it.tagPrinted ? "Yes" : "No",
        it.lastCheckedAt ? String(it.lastCheckedAt).slice(0, 10) : "",
        it.notes || "",
        it.updatedAt ? String(it.updatedAt).slice(0, 19).replace("T", " ") : ""
      ]);
    }

    // Add TOTAL summary row with live Excel SUM formula
    const dataEndRow = list.length + 1;
    const totalRowIndex = list.length + 2;
    const totalPriceSum = list.reduce((acc, it) => acc + (Number(it.price) || 0), 0);
    rows.push([
      "TOTAL",
      `${list.length} item(s)`,
      "",
      "",
      "",
      "",
      "",
      "",
      { t: "n", v: totalPriceSum, f: list.length ? `SUM(I2:I${dataEndRow})` : "0" },
      "",
      `${list.filter((i) => i.tagPrinted).length} printed`,
      "",
      "",
      ""
    ]);

    const wsInv = XLSX.utils.aoa_to_sheet(rows);
    wsInv["!cols"] = [
      { wch: 16 }, // Asset Tag ID
      { wch: 16 }, // Brand
      { wch: 24 }, // Model
      { wch: 20 }, // Serial Number
      { wch: 18 }, // Category
      { wch: 20 }, // Location
      { wch: 18 }, // Custodian
      { wch: 16 }, // Date of Purchase
      { wch: 16 }, // Price
      { wch: 14 }, // Condition
      { wch: 12 }, // Tag Printed
      { wch: 14 }, // Last Checked
      { wch: 30 }, // Notes
      { wch: 20 }  // Updated At
    ];

    // Format price column as currency number
    const numFmt = `"${sym}"#,##0.00`;
    for (let r = 2; r <= totalRowIndex; r++) {
      const addr = `I${r}`;
      if (wsInv[addr]) {
        wsInv[addr].z = numFmt;
      }
    }

    // Auto-filter over header + data rows (excluding TOTAL row)
    wsInv["!autofilter"] = { ref: `A1:N${Math.max(1, dataEndRow)}` };

    // Sheet 2: Summary Report
    const printedCount = list.filter((i) => i.tagPrinted).length;
    const needsAttnCount = list.filter((i) =>
      ["Needs Repair", "For Disposal", "Missing"].includes(i.condition)
    ).length;

    const summaryRows = [
      [`${school} — Equipment Inventory Summary Report`],
      ["Generated", new Date().toISOString().slice(0, 19).replace("T", " ")],
      ["Currency", `${currency} (${sym})`],
      [],
      ["KEY METRICS", "VALUE"],
      ["Total Equipment Items", list.length],
      [`Total Estimated Value (${currency})`, totalPriceSum],
      ["QR Tags Printed", printedCount],
      ["QR Tags Pending", list.length - printedCount],
      ["Items Needing Attention", needsAttnCount],
      [],
      ["BREAKDOWN BY CATEGORY", "COUNT", `TOTAL VALUE (${currency})`]
    ];

    const byCat = groupTotals(list, (i) => i.category, "General");
    for (const g of byCat) summaryRows.push([g.label, g.count, g.value]);

    summaryRows.push([]);
    summaryRows.push(["BREAKDOWN BY CONDITION", "COUNT", `TOTAL VALUE (${currency})`]);
    const byCond = groupTotals(list, (i) => i.condition, "Good");
    for (const g of byCond) summaryRows.push([g.label, g.count, g.value]);

    summaryRows.push([]);
    summaryRows.push(["BREAKDOWN BY LOCATION / ROOM", "COUNT", `TOTAL VALUE (${currency})`]);
    const byLoc = groupTotals(list, (i) => i.location, "Unassigned");
    for (const g of byLoc) summaryRows.push([g.label, g.count, g.value]);

    const wsSum = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSum["!cols"] = [{ wch: 36 }, { wch: 16 }, { wch: 22 }];

    // Format currency cells inside Summary Report
    if (wsSum["B7"]) wsSum["B7"].z = numFmt;
    for (let r = 13; r <= summaryRows.length; r++) {
      const cell = wsSum[`C${r}`];
      if (cell && typeof cell.v === "number") cell.z = numFmt;
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsInv, "Equipment Inventory");
    XLSX.utils.book_append_sheet(wb, wsSum, "Summary Report");
    return wb;
  }

  function exportToXlsx(items, settings = {}, suffix = "") {
    const XLSX = getXLSX();
    const wb = buildWorkbook(items, settings);
    const arr = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    const blob = new Blob([arr], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const base = slugFilename(settings.schoolName || "School_Equipment");
    const extra = suffix ? `_${slugFilename(suffix)}` : "";
    const filename = `${base}_Inventory${extra}_${todayISO ? todayISO() : "export"}.xlsx`;
    downloadBlob(blob, filename);
    return filename;
  }

  function exportJsonBackup(items, settings = {}) {
    const payload = {
      app: "EquipTag QR",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings,
      items
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json"
    });
    const base = slugFilename(settings.schoolName || "School_Equipment");
    const filename = `${base}_Backup_${todayISO ? todayISO() : "backup"}.json`;
    downloadBlob(blob, filename);
    return filename;
  }

  function mapHeaderKey(rawHeader) {
    const h = String(rawHeader || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    if (["assettagid", "assettag", "tagid", "propertyno", "propertynumber", "tag", "itemcode"].includes(h)) return "assetTag";
    if (["brand", "make", "manufacturer"].includes(h)) return "brand";
    if (["model", "modelname", "modelno", "modelnumber"].includes(h)) return "model";
    if (["serialnumber", "serialno", "serial", "sn"].includes(h)) return "serialNumber";
    if (["category", "type", "group", "classification"].includes(h)) return "category";
    if (["locationroom", "location", "room", "office", "department", "area"].includes(h)) return "location";
    if (["custodian", "assignedto", "personincharge", "owner", "holder"].includes(h)) return "custodian";
    if (["dateofpurchase", "purchasedate", "datepurchased", "dateacquired", "acquisitiondate", "date"].includes(h)) return "dateOfPurchase";
    if (h.startsWith("price") || ["unitcost", "cost", "amount", "value", "unitprice"].includes(h)) return "price";
    if (["condition", "status", "state"].includes(h)) return "condition";
    if (["tagprinted", "printed", "qrprinted"].includes(h)) return "tagPrinted";
    if (["notes", "remarks", "description", "comment", "comments"].includes(h)) return "notes";
    return null;
  }

  function excelSerialToISO(val) {
    if (typeof val === "number" && val > 20000 && val < 80000) {
      const utcDays = Math.floor(val - 25569);
      const dt = new Date(utcDays * 86400 * 1000);
      return dt.toISOString().slice(0, 10);
    }
    const s = String(val == null ? "" : val).trim();
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, "0");
      const d = String(parsed.getDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
    return s;
  }

  function parseSpreadsheetBuffer(arrayBuffer) {
    const XLSX = getXLSX();
    const wb = XLSX.read(arrayBuffer, { type: "array" });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) return [];
    const ws = wb.Sheets[firstSheetName];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
    if (aoa.length < 2) return [];

    const headerRow = aoa[0];
    const colMap = headerRow.map(mapHeaderKey);
    const imported = [];

    for (let r = 1; r < aoa.length; r++) {
      const row = aoa[r];
      if (!row || row.every((c) => String(c).trim() === "")) continue;
      // Skip our exported TOTAL row
      if (String(row[0] || "").trim().toUpperCase() === "TOTAL") continue;

      const obj = {};
      for (let c = 0; c < colMap.length; c++) {
        const key = colMap[c];
        if (!key) continue;
        const val = row[c];
        if (key === "price") {
          obj[key] = parsePrice ? parsePrice(val) : Number(val) || 0;
        } else if (key === "dateOfPurchase") {
          obj[key] = excelSerialToISO(val);
        } else if (key === "tagPrinted") {
          obj[key] = /^(yes|true|1|printed)$/i.test(String(val || "").trim());
        } else {
          obj[key] = String(val == null ? "" : val).trim();
        }
      }
      if (obj.brand || obj.model || obj.serialNumber || obj.assetTag) {
        imported.push(obj);
      }
    }
    return imported;
  }

  global.EQ_EXCEL = {
    buildWorkbook,
    exportToXlsx,
    exportJsonBackup,
    parseSpreadsheetBuffer
  };
})(typeof window !== "undefined" ? window : globalThis);
