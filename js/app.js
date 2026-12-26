/* EquipTag QR — Main Application Controller
 * Offline-first Android tablet school equipment inventory manager.
 */
(function () {
  "use strict";

  const {
    esc,
    loadSettings,
    saveSettings,
    formatMoney,
    formatMoneyExact,
    formatDate,
    formatDateTime,
    todayISO,
    SFX,
    compressImageFile,
    bindHoldToConfirm,
    showToast,
    debounce
  } = window.EQ_UTILS;

  const DB = window.EQ_DB;
  const QR = window.EQ_QR;
  const XL = window.EQ_EXCEL;
  const AN = window.EQ_ANALYTICS;

  const state = {
    tab: "home",
    items: [],
    settings: loadSettings(),
    search: "",
    categoryFilter: "All",
    conditionFilter: "All",
    tagFilter: "All",
    sortBy: "updated-desc",
    selectedIds: new Set(),
    tagSource: "unprinted", // "unprinted" | "all" | "selected"
    tagCategory: "All",
    chartMode: "category", // "category" | "condition" | "location"
    chartMetric: "count", // "count" | "value"
    selectedSlice: -1,
    scanner: null,
    lastScanText: "",
    deferredInstallPrompt: null
  };

  SFX.setEnabled(state.settings.sfxEnabled !== false);

  const VIEW_TITLES = {
    home: "Overview",
    inventory: "Inventory",
    scan: "Scan QR",
    tags: "Print tags",
    reports: "Reports"
  };

  const ICON_PIN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>`;
  const ICON_USER = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12a4.2 4.2 0 1 0-4.2-4.2A4.2 4.2 0 0 0 12 12zm0 2.1c-3.3 0-7.5 1.7-7.5 4.4V20h15v-1.5c0-2.7-4.2-4.4-7.5-4.4z"/></svg>`;

  function conditionBadgeClass(cond) {
    if (cond === "Good") return "badge-good";
    if (cond === "Fair") return "badge-fair";
    if (cond === "Needs Repair") return "badge-repair";
    if (cond === "For Disposal" || cond === "Missing") return "badge-bad";
    return "badge-muted";
  }

  function getCategories() {
    const set = new Set(DB.DEFAULT_CATEGORIES);
    for (const it of state.items) {
      if (it.category) set.add(it.category);
    }
    return Array.from(set);
  }

  function getFilteredItems() {
    const q = state.search.trim().toLowerCase();
    const list = state.items.filter((it) => {
      if (state.categoryFilter !== "All" && (it.category || "General") !== state.categoryFilter) return false;
      if (state.conditionFilter === "Flagged") {
        if (!["Needs Repair", "For Disposal", "Missing"].includes(it.condition)) return false;
      } else if (state.conditionFilter !== "All" && it.condition !== state.conditionFilter) {
        return false;
      }
      if (state.tagFilter === "Printed" && !it.tagPrinted) return false;
      if (state.tagFilter === "Unprinted" && it.tagPrinted) return false;

      if (q) {
        const hay = [
          it.assetTag,
          it.brand,
          it.model,
          it.serialNumber,
          it.category,
          it.location,
          it.custodian,
          it.notes
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (state.sortBy) {
        case "asset-asc":
          return (a.assetTag || "").localeCompare(b.assetTag || "");
        case "brand-asc":
          return `${a.brand} ${a.model}`.localeCompare(`${b.brand} ${b.model}`);
        case "price-desc":
          return (Number(b.price) || 0) - (Number(a.price) || 0);
        case "price-asc":
          return (Number(a.price) || 0) - (Number(b.price) || 0);
        case "date-desc":
          return (b.dateOfPurchase || "").localeCompare(a.dateOfPurchase || "");
        case "date-asc":
          return (a.dateOfPurchase || "").localeCompare(b.dateOfPurchase || "");
        default:
          return (b.updatedAt || "").localeCompare(a.updatedAt || "");
      }
    });

    return list;
  }

  function updateHeaderSchool() {
    const school = state.settings.schoolName || "School Property Office";
    document.getElementById("headerSchool").textContent = school;
    document.getElementById("navSchoolName").textContent = school;
    document.getElementById("headerTitle").textContent = VIEW_TITLES[state.tab] || "EquipTag QR";
  }

  function updateNetworkPill() {
    const pill = document.getElementById("netStatusPill");
    const text = document.getElementById("netStatusText");
    const banner = document.getElementById("offlineBanner");
    const online = navigator.onLine;
    pill.classList.toggle("is-offline", !online);
    text.textContent = online ? "Local DB" : "Offline";
    banner.hidden = online;
  }

  // ==================== SHEET MODAL (Guidebook Ch. 13: bind ALL [data-close]) ====================

  function openSheet(title, bodyHtml, footerHtml = "", onOpen = null) {
    const backdrop = document.getElementById("sheetBackdrop");
    document.getElementById("sheetTitle").textContent = title;
    document.getElementById("sheetBody").innerHTML = bodyHtml;
    document.getElementById("sheetFooter").innerHTML = footerHtml;
    backdrop.hidden = false;
    document.body.style.overflow = "hidden";

    // Always bind EVERY [data-close] button inside the modal (header X, Cancel, Close)
    backdrop.querySelectorAll("[data-close]").forEach((btn) => {
      btn.onclick = () => closeSheet();
    });

    if (typeof onOpen === "function") onOpen(backdrop);
  }

  function closeSheet() {
    const backdrop = document.getElementById("sheetBackdrop");
    backdrop.hidden = true;
    document.body.style.overflow = "";
  }

  // ==================== NAVIGATION ====================

  function switchTab(tab, opts = {}) {
    if (!VIEW_TITLES[tab]) tab = "home";
    const prevTab = state.tab;
    state.tab = tab;

    if (prevTab === "scan" && tab !== "scan" && state.scanner) {
      state.scanner.stop();
    }

    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
    document.querySelectorAll(".view").forEach((v) => {
      v.classList.toggle("active", v.dataset.view === tab);
    });
    updateHeaderSchool();
    if (!opts.silent) SFX.tap();
    renderCurrentTab();
  }

  function renderCurrentTab() {
    if (state.tab === "home") renderHome();
    else if (state.tab === "inventory") renderInventory();
    else if (state.tab === "scan") renderScan();
    else if (state.tab === "tags") renderTags();
    else if (state.tab === "reports") renderReports();
  }

  // ==================== VIEW 1: HOME DASHBOARD ====================

  function renderHome() {
    const el = document.getElementById("view-home");
    const list = state.items;
    const totalItems = list.length;
    const totalValue = list.reduce((s, i) => s + (Number(i.price) || 0), 0);
    const printedCount = list.filter((i) => i.tagPrinted).length;
    const unprintedCount = totalItems - printedCount;
    const flaggedCount = list.filter((i) =>
      ["Needs Repair", "For Disposal", "Missing"].includes(i.condition)
    ).length;

    const recent = list.slice(0, 6);
    const sym = state.settings.currencySymbol || "₱";

    el.innerHTML = `
      <div class="page-intro">
        <div>
          <h2>${esc(state.settings.schoolName || "School Property Office")}</h2>
          <p>Offline equipment ledger with printable QR labels, camera scanning, and Excel reporting.</p>
        </div>
        <div class="page-intro-actions">
          <button class="btn btn-primary" id="heroAddBtn" type="button">Add equipment</button>
          <button class="btn btn-ghost" id="heroScanBtn" type="button">Scan QR</button>
        </div>
      </div>

      <div class="stat-strip" role="region" aria-label="Inventory summary">
        <div class="stat-cell">
          <div class="stat-label">Total items</div>
          <div class="stat-value">${totalItems}</div>
          <div class="stat-note">${totalItems ? `${new Set(list.map((i) => i.category || "General")).size} categories` : "No records yet"}</div>
        </div>
        <div class="stat-cell">
          <div class="stat-label">Total value</div>
          <div class="stat-value">${esc(formatMoney(totalValue, sym))}</div>
          <div class="stat-note">${esc(state.settings.currency || "PHP")} recorded cost</div>
        </div>
        <div class="stat-cell">
          <div class="stat-label">Tags printed</div>
          <div class="stat-value">${printedCount}<span style="color:var(--ink-muted);font-weight:500"> / ${totalItems}</span></div>
          <div class="stat-note">${unprintedCount ? `${unprintedCount} pending sticker${unprintedCount === 1 ? "" : "s"}` : totalItems ? "All items labeled" : "None pending"}</div>
        </div>
        <div class="stat-cell">
          <div class="stat-label">Needs attention</div>
          <div class="stat-value ${flaggedCount ? "is-warn" : ""}">${flaggedCount}</div>
          <div class="stat-note">Repair, disposal, or missing</div>
        </div>
      </div>

      <div class="home-split">
        <div class="panel-flush">
          <div class="panel-head">
            <div>
              <h3 class="panel-title">Recent equipment</h3>
              <p class="panel-sub">Select a row to view details, print its label, or edit</p>
            </div>
            ${totalItems ? `<button class="btn btn-ghost btn-sm" id="homeViewAllBtn" type="button">View all (${totalItems})</button>` : ""}
          </div>
          ${
            recent.length
              ? `
                <div class="table-wrap" style="border:none;border-radius:0">
                  <table class="data-table" style="min-width:520px">
                    <thead>
                      <tr>
                        <th>Asset tag</th>
                        <th>Equipment</th>
                        <th>Assigned to</th>
                        <th>Location</th>
                        <th class="num-col">Price</th>
                        <th>Condition</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${recent.map((it) => `
                        <tr data-act="detail" data-id="${esc(it.id)}" style="cursor:pointer">
                          <td class="mono" style="color:var(--accent-ink);font-weight:600;white-space:nowrap">${esc(it.assetTag)}</td>
                          <td>
                            <div style="font-weight:600">${esc([it.brand, it.model].filter(Boolean).join(" ") || "Equipment")}</div>
                            <div class="mono" style="font-size:0.75rem;color:var(--ink-muted)">${esc(it.serialNumber || "No serial")}</div>
                          </td>
                          <td style="color:var(--ink-secondary);white-space:nowrap">${esc(it.custodian || "—")}</td>
                          <td style="color:var(--ink-secondary)">${esc(it.location || "—")}</td>
                          <td class="num-col" style="font-weight:600;white-space:nowrap">${esc(formatMoney(it.price, sym))}</td>
                          <td><span class="badge ${conditionBadgeClass(it.condition)}">${esc(it.condition)}</span></td>
                        </tr>
                      `).join("")}
                    </tbody>
                  </table>
                </div>
              `
              : `
                <div class="empty-state" style="border:none;border-radius:0">
                  <svg viewBox="0 0 24 24"><path d="M20 6h-8l-2-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-4 10H8v-2h8v2zm2-4H8v-2h10v2z"/></svg>
                  <h3>No equipment recorded yet</h3>
                  <p>Add your first school item or load 6 sample records to try QR printing, scanning, and Excel export.</p>
                  <div class="empty-actions">
                    <button class="btn btn-primary" id="emptyAddBtn" type="button">Add first item</button>
                    <button class="btn btn-ghost" id="emptyDemoBtn" type="button">Load sample data</button>
                  </div>
                </div>
              `
          }
        </div>

        <div class="panel-flush">
          <div class="panel-head">
            <div>
              <h3 class="panel-title">Next actions</h3>
              <p class="panel-sub">Common property office tasks</p>
            </div>
          </div>
          <div class="action-list">
            <button class="action-row" id="qaTags" type="button">
              <span class="action-row-left">
                <span class="action-row-icon ${unprintedCount ? "tone-warn" : "tone-accent"}">
                  <svg viewBox="0 0 24 24"><path d="M19 8h-1V3H6v5H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zM8 5h8v3H8V5zm8 14H8v-4h8v4z"/></svg>
                </span>
                <span>
                  <span class="action-row-title" style="display:block">Print QR sticker sheet</span>
                  <span class="action-row-sub">${unprintedCount ? `${unprintedCount} item${unprintedCount === 1 ? "" : "s"} waiting for a label` : "Reprint existing labels anytime"}</span>
                </span>
              </span>
            </button>
            <button class="action-row" id="qaScan" type="button">
              <span class="action-row-left">
                <span class="action-row-icon tone-accent">
                  <svg viewBox="0 0 24 24"><path d="M4 8V5a1 1 0 0 1 1-1h3v2H6v2H4zm12-4h3a1 1 0 0 1 1 1v3h-2V6h-2V4zM6 16v2h2v2H5a1 1 0 0 1-1-1v-3h2zm14 0v3a1 1 0 0 1-1 1h-3v-2h2v-2h2zM4 11h16v2H4z"/></svg>
                </span>
                <span>
                  <span class="action-row-title" style="display:block">Scan equipment QR</span>
                  <span class="action-row-sub">Camera, photo upload, or manual ID</span>
                </span>
              </span>
            </button>
            <button class="action-row" id="qaExport" type="button">
              <span class="action-row-left">
                <span class="action-row-icon">
                  <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm1 15l-2.5-3.2L10 17H8l3.5-4.5L8.3 8.5h2l2.2 3 2.2-3h2l-3.2 4 3.5 4.5H15zM13 9V3.5L18.5 9H13z"/></svg>
                </span>
                <span>
                  <span class="action-row-title" style="display:block">Export Excel report (.xlsx)</span>
                  <span class="action-row-sub">Two-sheet workbook with totals formula</span>
                </span>
              </span>
            </button>
            <button class="action-row" id="qaAdd" type="button">
              <span class="action-row-left">
                <span class="action-row-icon">
                  <svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>
                </span>
                <span>
                  <span class="action-row-title" style="display:block">Register new equipment</span>
                  <span class="action-row-sub">Auto-assigns next asset tag number</span>
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <div class="attribution-note">
        EquipTag QR · Developed by Robotics and Innovations-Oriented Nexus
      </div>
    `;

    el.querySelector("#heroAddBtn").onclick = () => openItemForm();
    el.querySelector("#heroScanBtn").onclick = () => switchTab("scan");
    el.querySelector("#qaAdd").onclick = () => openItemForm();
    el.querySelector("#qaScan").onclick = () => switchTab("scan");
    el.querySelector("#qaTags").onclick = () => {
      state.tagSource = unprintedCount > 0 ? "unprinted" : "all";
      switchTab("tags");
    };
    el.querySelector("#qaExport").onclick = handleExportExcel;

    const viewAll = el.querySelector("#homeViewAllBtn");
    if (viewAll) viewAll.onclick = () => switchTab("inventory");

    const emptyAdd = el.querySelector("#emptyAddBtn");
    if (emptyAdd) emptyAdd.onclick = () => openItemForm();
    const emptyDemo = el.querySelector("#emptyDemoBtn");
    if (emptyDemo) emptyDemo.onclick = loadSampleData;

    bindEquipmentCardEvents(el);
  }

  function renderEquipCardHtml(item, showCheckbox = true) {
    const selected = state.selectedIds.has(item.id);
    const title = [item.brand, item.model].filter(Boolean).join(" ").trim() || "Unnamed Equipment";
    const thumbHtml = item.photoDataUrl
      ? `<img src="${esc(item.photoDataUrl)}" alt="${esc(title)}" />`
      : QR.renderQrSvg(DB.encodeQrPayload(item), { size: 50, ecLevel: "M", quiet: 1 });

    return `
      <div class="equip-card ${selected ? "selected" : ""}" data-id="${esc(item.id)}">
        <div class="equip-top">
          ${showCheckbox ? `<input type="checkbox" class="equip-check" data-check="${esc(item.id)}" ${selected ? "checked" : ""} aria-label="Select ${esc(item.assetTag)}" />` : ""}
          <div class="equip-thumb" data-act="detail" data-id="${esc(item.id)}" style="cursor:pointer">${thumbHtml}</div>
          <div class="equip-head" data-act="detail" data-id="${esc(item.id)}" style="cursor:pointer">
            <div class="equip-asset">${esc(item.assetTag)}</div>
            <div class="equip-name">${esc(title)}</div>
            <div class="equip-serial">S/N: ${esc(item.serialNumber || "—")}</div>
          </div>
        </div>
        <div class="equip-meta">
          <span class="equip-price">${esc(formatMoney(item.price, state.settings.currencySymbol))}</span>
          <span>${esc(formatDate(item.dateOfPurchase))}</span>
          ${item.custodian ? `<span class="equip-meta-item">${ICON_USER}${esc(item.custodian)}</span>` : ""}
          ${item.location ? `<span class="equip-meta-item">${ICON_PIN}${esc(item.location)}</span>` : ""}
          <span>${esc(item.category || "General")}</span>
        </div>
        <div class="equip-actions">
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span class="badge ${conditionBadgeClass(item.condition)}">${esc(item.condition)}</span>
            <span class="badge ${item.tagPrinted ? "badge-violet" : "badge-muted"}">${item.tagPrinted ? "Tag Printed" : "No Sticker"}</span>
          </div>
          <div class="equip-action-btns">
            <button class="btn btn-ghost btn-sm" data-act="qr" data-id="${esc(item.id)}" type="button">QR</button>
            <button class="btn btn-ghost btn-sm" data-act="edit" data-id="${esc(item.id)}" type="button">Edit</button>
          </div>
        </div>
      </div>
    `;
  }

  function bindEquipmentCardEvents(container) {
    container.querySelectorAll("[data-act]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = el.dataset.id;
        const act = el.dataset.act;
        const item = state.items.find((x) => x.id === id);
        if (!item) return;
        if (act === "detail") openItemDetail(item);
        else if (act === "edit") openItemForm(item);
        else if (act === "qr") openSingleQrModal(item);
      });
    });

    container.querySelectorAll("[data-check]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.dataset.check;
        if (cb.checked) state.selectedIds.add(id);
        else state.selectedIds.delete(id);
        SFX.tap();
        renderInventory();
      });
    });
  }

  // ==================== VIEW 2: INVENTORY LIST ====================

  function renderInventory() {
    const el = document.getElementById("view-inventory");
    const filtered = getFilteredItems();
    const cats = ["All", ...getCategories()];
    const selCount = state.selectedIds.size;
    const isTable = state.settings.viewMode === "table";
    const hasFilters = Boolean(
      state.search.trim() ||
      state.categoryFilter !== "All" ||
      state.conditionFilter !== "All" ||
      state.tagFilter !== "All"
    );
    const allVisibleSelected = filtered.length > 0 && filtered.every((i) => state.selectedIds.has(i.id));

    el.innerHTML = `
      <div class="inv-toolbar">
        <div class="inv-search-row">
          <div class="search-wrap">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
            <input class="input search-input" id="invSearch" type="search" placeholder="Search brand, model, serial, room..." value="${esc(state.search)}" aria-label="Search equipment" />
          </div>
          <div class="inv-view-toggle" role="group" aria-label="View layout">
            <button class="inv-view-btn ${!isTable ? "active" : ""}" data-viewmode="grid" type="button" aria-label="Card view" title="Card view">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z"/></svg>
            </button>
            <button class="inv-view-btn ${isTable ? "active" : ""}" data-viewmode="table" type="button" aria-label="Table view" title="Table view">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v3H3V5zm0 5.5h18v3H3v-3zM3 16h18v3H3v-3z"/></svg>
            </button>
          </div>
        </div>

        <div class="inv-filter-grid">
          <select class="select select-sm" id="invCategory" aria-label="Filter by category">
            ${cats.map((c) => `<option value="${esc(c)}" ${state.categoryFilter === c ? "selected" : ""}>${esc(c === "All" ? "All categories" : c)}</option>`).join("")}
          </select>
          <select class="select select-sm" id="invCondition" aria-label="Filter by condition">
            <option value="All" ${state.conditionFilter === "All" ? "selected" : ""}>Any condition</option>
            <option value="Good" ${state.conditionFilter === "Good" ? "selected" : ""}>Good</option>
            <option value="Fair" ${state.conditionFilter === "Fair" ? "selected" : ""}>Fair</option>
            <option value="Flagged" ${state.conditionFilter === "Flagged" ? "selected" : ""}>Needs attention</option>
          </select>
          <select class="select select-sm" id="invTagFilter" aria-label="Filter by tag status">
            <option value="All" ${state.tagFilter === "All" ? "selected" : ""}>Any tag status</option>
            <option value="Unprinted" ${state.tagFilter === "Unprinted" ? "selected" : ""}>No sticker</option>
            <option value="Printed" ${state.tagFilter === "Printed" ? "selected" : ""}>Tag printed</option>
          </select>
          <select class="select select-sm" id="invSort" aria-label="Sort equipment">
            <option value="updated-desc" ${state.sortBy === "updated-desc" ? "selected" : ""}>Recently updated</option>
            <option value="asset-asc" ${state.sortBy === "asset-asc" ? "selected" : ""}>Asset tag (A–Z)</option>
            <option value="brand-asc" ${state.sortBy === "brand-asc" ? "selected" : ""}>Brand and model</option>
            <option value="price-desc" ${state.sortBy === "price-desc" ? "selected" : ""}>Price (high–low)</option>
            <option value="price-asc" ${state.sortBy === "price-asc" ? "selected" : ""}>Price (low–high)</option>
            <option value="date-desc" ${state.sortBy === "date-desc" ? "selected" : ""}>Purchase date (new)</option>
            <option value="date-asc" ${state.sortBy === "date-asc" ? "selected" : ""}>Purchase date (old)</option>
          </select>
        </div>
      </div>

      ${selCount ? `
        <div class="batch-bar">
          <strong>${selCount} selected</strong>
          <div class="batch-actions">
            <button class="btn btn-primary btn-sm" id="batchPrintBtn" type="button">Print tags</button>
            <button class="btn btn-ghost btn-sm" id="batchExportBtn" type="button">Export .xlsx</button>
            <button class="btn btn-danger btn-sm hold-btn" id="batchDeleteBtn" type="button"><span>Hold to delete</span></button>
            <button class="btn btn-ghost btn-sm" id="batchClearBtn" type="button">Clear</button>
          </div>
        </div>
      ` : ""}

      <div class="inv-summary-row">
        <div class="inv-summary-left">
          <span><strong>${filtered.length}</strong> of <strong>${state.items.length}</strong> items</span>
          ${filtered.length ? `<button class="link-btn" id="invSelectAllBtn" type="button">${allVisibleSelected ? "Unselect all" : "Select all"}</button>` : ""}
          ${hasFilters ? `<button class="link-btn" id="invClearFiltersBtn" type="button" style="color:var(--ink-secondary)">Clear filters</button>` : ""}
        </div>
        <button class="btn btn-ghost btn-sm" id="invExportFiltered" type="button" ${filtered.length ? "" : "disabled"}>Export Excel</button>
      </div>

      ${
        !filtered.length
          ? `<div class="empty-state">
              <svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
              <h3>${state.items.length ? "No matching equipment" : "Inventory is empty"}</h3>
              <p>${state.items.length ? "Try clearing your search or filter selections." : "Add your first item to create a record and printable QR tag."}</p>
              <div class="empty-actions">
                ${state.items.length
                  ? `<button class="btn btn-ghost" id="invResetFilters" type="button">Clear filters</button>`
                  : `<button class="btn btn-primary" id="invEmptyAdd" type="button">Add equipment</button>`}
              </div>
            </div>`
          : isTable
          ? renderEquipTableHtml(filtered)
          : `<div class="equip-grid">${filtered.map((it) => renderEquipCardHtml(it, true)).join("")}</div>`
      }
    `;

    const searchInput = el.querySelector("#invSearch");
    const debouncedSearch = debounce((val) => {
      state.search = val;
      const pos = searchInput.selectionStart;
      renderInventory();
      const again = document.getElementById("invSearch");
      if (again) {
        again.focus();
        try { again.setSelectionRange(pos, pos); } catch (_) {}
      }
    }, 180);
    searchInput.addEventListener("input", () => debouncedSearch(searchInput.value));

    el.querySelector("#invCategory").onchange = (e) => {
      state.categoryFilter = e.target.value;
      SFX.tap();
      renderInventory();
    };
    el.querySelector("#invCondition").onchange = (e) => {
      state.conditionFilter = e.target.value;
      SFX.tap();
      renderInventory();
    };
    el.querySelector("#invTagFilter").onchange = (e) => {
      state.tagFilter = e.target.value;
      SFX.tap();
      renderInventory();
    };
    el.querySelector("#invSort").onchange = (e) => {
      state.sortBy = e.target.value;
      SFX.tap();
      renderInventory();
    };

    el.querySelectorAll("[data-viewmode]").forEach((btn) => {
      btn.onclick = () => {
        state.settings = saveSettings({ ...state.settings, viewMode: btn.dataset.viewmode });
        SFX.tap();
        renderInventory();
      };
    });

    const selectAllBtn = el.querySelector("#invSelectAllBtn");
    if (selectAllBtn) {
      selectAllBtn.onclick = () => {
        if (allVisibleSelected) filtered.forEach((i) => state.selectedIds.delete(i.id));
        else filtered.forEach((i) => state.selectedIds.add(i.id));
        SFX.tap();
        renderInventory();
      };
    }

    const clearFilters = () => {
      state.search = "";
      state.categoryFilter = "All";
      state.conditionFilter = "All";
      state.tagFilter = "All";
      SFX.tap();
      renderInventory();
    };
    const clearTopBtn = el.querySelector("#invClearFiltersBtn");
    if (clearTopBtn) clearTopBtn.onclick = clearFilters;
    const resetBtn = el.querySelector("#invResetFilters");
    if (resetBtn) resetBtn.onclick = clearFilters;

    el.querySelector("#invExportFiltered").onclick = () => handleExportExcel(filtered, "Filtered");

    const emptyAdd = el.querySelector("#invEmptyAdd");
    if (emptyAdd) emptyAdd.onclick = () => openItemForm();

    if (selCount) {
      el.querySelector("#batchPrintBtn").onclick = () => {
        state.tagSource = "selected";
        switchTab("tags");
      };
      el.querySelector("#batchExportBtn").onclick = () => {
        const picked = state.items.filter((i) => state.selectedIds.has(i.id));
        handleExportExcel(picked, "Selected");
      };
      el.querySelector("#batchClearBtn").onclick = () => {
        state.selectedIds.clear();
        renderInventory();
      };
      bindHoldToConfirm(el.querySelector("#batchDeleteBtn"), async () => {
        const ids = Array.from(state.selectedIds);
        await DB.bulkDelete(ids);
        state.selectedIds.clear();
        await refreshItems();
        SFX.warn();
        showToast(`Deleted ${ids.length} item(s).`, "warn");
      });
    }

    bindEquipmentCardEvents(el);
  }

  function renderEquipTableHtml(items) {
    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width:36px"></th>
              <th>Asset tag</th>
              <th>Brand and model</th>
              <th>Serial no.</th>
              <th>Purchased</th>
              <th class="num-col">Price</th>
              <th>Assigned to</th>
              <th>Location</th>
              <th>Condition</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((it) => {
              const sel = state.selectedIds.has(it.id);
              return `
                <tr class="${sel ? "selected" : ""}">
                  <td><input type="checkbox" class="equip-check" data-check="${esc(it.id)}" ${sel ? "checked" : ""} aria-label="Select ${esc(it.assetTag)}" /></td>
                  <td class="mono" style="color:var(--accent-ink);font-weight:700;cursor:pointer" data-act="detail" data-id="${esc(it.id)}">${esc(it.assetTag)}</td>
                  <td style="font-weight:600;cursor:pointer" data-act="detail" data-id="${esc(it.id)}">${esc([it.brand, it.model].filter(Boolean).join(" ") || "—")}</td>
                  <td class="mono" style="color:var(--ink-muted)">${esc(it.serialNumber || "—")}</td>
                  <td style="white-space:nowrap">${esc(formatDate(it.dateOfPurchase))}</td>
                  <td class="num-col" style="font-weight:700;white-space:nowrap">${esc(formatMoney(it.price, state.settings.currencySymbol))}</td>
                  <td style="white-space:nowrap">${esc(it.custodian || "—")}</td>
                  <td>${esc(it.location || "—")}</td>
                  <td><span class="badge ${conditionBadgeClass(it.condition)}">${esc(it.condition)}</span></td>
                  <td>
                    <div style="display:flex;gap:6px">
                      <button class="btn btn-ghost btn-sm" data-act="qr" data-id="${esc(it.id)}" type="button">QR</button>
                      <button class="btn btn-ghost btn-sm" data-act="edit" data-id="${esc(it.id)}" type="button">Edit</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==================== VIEW 3: QR SCANNER ====================

  function renderScan() {
    const el = document.getElementById("view-scan");
    el.innerHTML = `
      <div class="scan-layout">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Camera QR scanner</h3>
              <p class="card-sub">Point at a printed sticker or upload a photo</p>
            </div>
          </div>

          <div class="scanner-box">
            <video id="scanVideo" muted playsinline></video>
            <div class="scan-reticle">
              <div class="scan-corner-b"></div>
              <div class="scan-laser"></div>
            </div>
            <div class="scan-status" id="scanStatus">Select Start camera to scan a sticker</div>
          </div>

          <div class="scan-controls">
            <button class="btn btn-primary" id="scanToggleBtn" type="button">Start camera</button>
            <label class="btn btn-ghost" style="cursor:pointer">
              Scan from photo
              <input id="scanPhotoInput" type="file" accept="image/*" capture="environment" hidden />
            </label>
            <button class="btn btn-ghost" id="scanSwitchBtn" type="button">Flip camera</button>
            <button class="btn btn-ghost" id="scanTorchBtn" type="button">Light</button>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Manual lookup</h3>
              <p class="card-sub">Enter an asset tag ID or serial number</p>
            </div>
          </div>
          <form id="manualLookupForm" class="lookup-form">
            <input class="input" id="manualLookupInput" type="text" placeholder="e.g. EQ-2026-0001 or S/N" autocomplete="off" />
            <button class="btn btn-primary" type="submit">Find</button>
          </form>

          <div id="scanResultHost">
            <div class="empty-state" style="padding:24px 14px">
              <svg viewBox="0 0 24 24"><path d="M4 8V5a1 1 0 0 1 1-1h3v2H6v2H4zm12-4h3a1 1 0 0 1 1 1v3h-2V6h-2V4zM6 16v2h2v2H5a1 1 0 0 1-1-1v-3h2zm14 0v3a1 1 0 0 1-1 1h-3v-2h2v-2h2zM7 11h10v2H7z"/></svg>
              <h3>Ready to scan</h3>
              <p>Point your camera at any EquipTag sticker to view its full record.</p>
            </div>
          </div>
        </div>
      </div>
    `;

    const videoEl = el.querySelector("#scanVideo");
    const statusEl = el.querySelector("#scanStatus");
    const toggleBtn = el.querySelector("#scanToggleBtn");
    const setStatus = (msg) => {
      if (statusEl) statusEl.textContent = msg;
    };
    const syncToggleBtn = () => {
      const active = state.scanner && state.scanner.isRunning();
      toggleBtn.textContent = active ? "Stop camera" : "Start camera";
      toggleBtn.classList.toggle("btn-primary", !active);
      toggleBtn.classList.toggle("btn-ghost", active);
    };

    if (state.scanner) state.scanner.stop();
    state.scanner = QR.createScanner({
      videoEl,
      onDetect: (raw) => handleScanResult(raw, true),
      onStatus: setStatus,
      onError: (msg) => {
        setStatus(msg);
        syncToggleBtn();
        SFX.warn();
      }
    });

    toggleBtn.onclick = async () => {
      if (state.scanner.isRunning()) {
        state.scanner.stop();
        setStatus("Camera stopped");
      } else {
        await state.scanner.start();
      }
      syncToggleBtn();
    };
    el.querySelector("#scanSwitchBtn").onclick = () => state.scanner.switchCamera();
    el.querySelector("#scanTorchBtn").onclick = async () => {
      if (!state.scanner.hasTorch()) {
        showToast("Flashlight is not available on this camera.", "warn");
        return;
      }
      const on = await state.scanner.toggleTorch();
      SFX.toggle(on);
      showToast(on ? "Flashlight on" : "Flashlight off");
    };

    el.querySelector("#scanPhotoInput").onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      setStatus("Reading QR from photo...");
      try {
        const code = await state.scanner.decodeImageFile(file);
        if (code) handleScanResult(code, true);
        else {
          SFX.error();
          setStatus("No QR code found in that photo. Try a closer, clearer shot.");
          showToast("No QR code detected in photo.", "error");
        }
      } catch (err) {
        SFX.error();
        showToast(err.message || "Could not decode photo.", "error");
      }
    };

    el.querySelector("#manualLookupForm").onsubmit = (e) => {
      e.preventDefault();
      const val = el.querySelector("#manualLookupInput").value.trim();
      if (!val) return;
      handleScanResult(val, false);
    };
  }

  function handleScanResult(raw, fromCamera) {
    state.lastScanText = raw;
    const hit = DB.findItemByQr(state.items, raw);
    const host = document.getElementById("scanResultHost");

    if (hit) {
      SFX.scanOk();
      if (fromCamera && navigator.vibrate) {
        try { navigator.vibrate(70); } catch (_) {}
      }
      if (host) {
        host.innerHTML = `
          <div style="border:1px solid #b8dcd4;background:var(--ok-soft);border-radius:var(--radius-control);padding:14px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
              <span class="badge badge-good">Match found</span>
              <span class="mono" style="color:var(--accent-ink);font-weight:700">${esc(hit.assetTag)}</span>
            </div>
            <div style="font-size:1rem;font-weight:700;margin-bottom:4px;color:var(--ink)">${esc([hit.brand, hit.model].filter(Boolean).join(" ") || "Equipment")}</div>
            <div style="font-size:0.8125rem;color:var(--ink-secondary);margin-bottom:12px">
              Serial: ${esc(hit.serialNumber || "—")}<br/>
              ${esc(formatMoney(hit.price, state.settings.currencySymbol))} · Purchased ${esc(formatDate(hit.dateOfPurchase))}
              ${hit.custodian ? `<br/>Assigned to: ${esc(hit.custodian)}` : ""}
              ${hit.location ? `<br/>Location: ${esc(hit.location)}` : ""}
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" id="scanOpenDetail" type="button">View details</button>
              <button class="btn btn-ghost btn-sm" id="scanMarkChecked" type="button">Mark checked</button>
              <button class="btn btn-ghost btn-sm" id="scanEditBtn" type="button">Edit</button>
            </div>
          </div>
        `;
        host.querySelector("#scanOpenDetail").onclick = () => openItemDetail(hit);
        host.querySelector("#scanEditBtn").onclick = () => openItemForm(hit);
        host.querySelector("#scanMarkChecked").onclick = async () => {
          hit.lastCheckedAt = new Date().toISOString();
          hit.updatedAt = hit.lastCheckedAt;
          await DB.saveItem(hit);
          await refreshItems(false);
          SFX.save();
          showToast(`${hit.assetTag} marked checked today!`, "success");
        };
      }
      openItemDetail(hit);
    } else {
      SFX.error();
      const parsed = DB.parseQrPayload(raw);
      if (host) {
        host.innerHTML = `
          <div style="border:1px solid #f1c6c6;background:var(--danger-soft);border-radius:var(--radius-control);padding:14px">
            <span class="badge badge-bad" style="margin-bottom:8px">Not found</span>
            <div style="font-size:0.875rem;font-weight:700;margin-bottom:4px;color:var(--ink)">No equipment matches:</div>
            <div class="mono" style="font-size:0.8125px;color:var(--danger);word-break:break-all;margin-bottom:10px">${esc(parsed.raw)}</div>
            <button class="btn btn-primary btn-sm" id="scanCreateFromTag" type="button">Register item with this tag</button>
          </div>
        `;
        host.querySelector("#scanCreateFromTag").onclick = () => {
          openItemForm({ assetTag: parsed.key });
        };
      }
      showToast("QR tag not found in local database.", "error");
    }
  }

  // ==================== VIEW 4: QR TAG PRINTER ====================

  function getTagItems() {
    let list = state.items;
    if (state.tagSource === "unprinted") {
      list = list.filter((i) => !i.tagPrinted);
    } else if (state.tagSource === "selected") {
      list = list.filter((i) => state.selectedIds.has(i.id));
    }
    if (state.tagCategory !== "All") {
      list = list.filter((i) => (i.category || "General") === state.tagCategory);
    }
    return list;
  }

  function renderTags() {
    const el = document.getElementById("view-tags");
    const layout = state.settings.tagLayout || "medium";
    const f = state.settings.tagFields || {};
    const items = getTagItems();
    const cats = ["All", ...getCategories()];

    el.innerHTML = `
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <div>
            <h3 class="card-title">Sticker designer</h3>
            <p class="card-sub">High-contrast black-on-white labels ready to print and stick</p>
          </div>
          <div class="tag-action-pair">
            <button class="btn btn-ghost" id="tagMarkPrintedBtn" type="button" ${items.length ? "" : "disabled"}>Mark ${items.length} printed</button>
            <button class="btn btn-primary" id="tagPrintBtn" type="button" ${items.length ? "" : "disabled"}>
              <svg viewBox="0 0 24 24"><path d="M19 8h-1V3H6v5H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zM8 5h8v3H8V5zm8 14H8v-4h8v4z"/></svg>
              Print ${items.length} tag${items.length === 1 ? "" : "s"}
            </button>
          </div>
        </div>

        <div class="filter-select-grid">
          <select class="select select-sm" id="tagSourceSelect" aria-label="Items to print">
            <option value="unprinted" ${state.tagSource === "unprinted" ? "selected" : ""}>Unprinted stickers only</option>
            <option value="all" ${state.tagSource === "all" ? "selected" : ""}>All equipment (${state.items.length})</option>
            <option value="selected" ${state.tagSource === "selected" ? "selected" : ""}>Selected in inventory (${state.selectedIds.size})</option>
          </select>

          <select class="select select-sm" id="tagCatSelect" aria-label="Category filter">
            ${cats.map((c) => `<option value="${esc(c)}" ${state.tagCategory === c ? "selected" : ""}>${esc(c === "All" ? "All categories" : c)}</option>`).join("")}
          </select>

          <select class="select select-sm" id="tagLayoutSelect" aria-label="Sticker layout size">
            <option value="large" ${layout === "large" ? "selected" : ""}>A4 large (2×3, 6/page)</option>
            <option value="medium" ${layout === "medium" ? "selected" : ""}>A4 medium (2×5, 10/page)</option>
            <option value="small" ${layout === "small" ? "selected" : ""}>A4 small (3×8, 24/page)</option>
            <option value="thermal" ${layout === "thermal" ? "selected" : ""}>Thermal label (50×30mm)</option>
          </select>
        </div>

        <div class="tag-field-grid">
          ${[
            ["schoolName", "School name"],
            ["brandModel", "Brand & model"],
            ["serialNumber", "Serial no."],
            ["location", "Location"],
            ["custodian", "Assigned to"],
            ["dateOfPurchase", "Purchase date"],
            ["price", "Price"]
          ].map(([key, label]) => `
            <label class="tag-field-opt">
              <input type="checkbox" data-tagfield="${key}" ${f[key] ? "checked" : ""} />
              <span>${label}</span>
            </label>
          `).join("")}
        </div>
      </div>

      ${
        items.length
          ? `<div class="card">
              <div class="card-header">
                <h3 class="card-title">Print preview (${items.length} sticker${items.length === 1 ? "" : "s"})</h3>
                <span class="card-sub">Select any sticker to download it as a PNG image</span>
              </div>
              <div class="tag-preview-grid tag-preview-grid--${esc(layout)}" id="tagPreviewGrid">
                ${items.map((it) => `
                  <div class="tag-preview-wrap" data-dl-id="${esc(it.id)}" title="Download PNG for ${esc(it.assetTag)}" style="cursor:pointer">
                    ${QR.buildTagCardHtml(it, state.settings, layout)}
                  </div>
                `).join("")}
              </div>
            </div>`
          : `<div class="empty-state">
              <svg viewBox="0 0 24 24"><path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm12 0h2v2h-2v-2zm4 0h2v4h-4v-2h2v-2z"/></svg>
              <h3>${state.items.length ? "No stickers match this filter" : "No equipment added yet"}</h3>
              <p>${!state.items.length ? "Add equipment items first to generate printable QR stickers." : state.tagSource === "unprinted" ? "Every current item already has a printed sticker. Switch to All equipment to reprint any tag." : "Select items in Inventory first, or switch to All equipment."}</p>
              <div class="empty-actions">
                ${state.items.length
                  ? `<button class="btn btn-primary" id="tagsShowAllBtn" type="button">Show all equipment</button>`
                  : `<button class="btn btn-primary" id="tagsAddBtn" type="button">Add equipment</button>`}
              </div>
            </div>`
      }
    `;

    el.querySelector("#tagSourceSelect").onchange = (e) => {
      state.tagSource = e.target.value;
      SFX.tap();
      renderTags();
    };
    el.querySelector("#tagCatSelect").onchange = (e) => {
      state.tagCategory = e.target.value;
      SFX.tap();
      renderTags();
    };
    el.querySelector("#tagLayoutSelect").onchange = (e) => {
      state.settings = saveSettings({ ...state.settings, tagLayout: e.target.value });
      SFX.tap();
      renderTags();
    };
    el.querySelectorAll("[data-tagfield]").forEach((cb) => {
      cb.onchange = () => {
        const key = cb.dataset.tagfield;
        state.settings = saveSettings({
          ...state.settings,
          tagFields: { ...state.settings.tagFields, [key]: cb.checked }
        });
        SFX.toggle(cb.checked);
        renderTags();
      };
    });

    const showAll = el.querySelector("#tagsShowAllBtn");
    if (showAll) {
      showAll.onclick = () => {
        state.tagSource = "all";
        state.tagCategory = "All";
        renderTags();
      };
    }
    const tagsAdd = el.querySelector("#tagsAddBtn");
    if (tagsAdd) tagsAdd.onclick = () => openItemForm();

    el.querySelector("#tagMarkPrintedBtn").onclick = async () => {
      if (!items.length) return;
      const now = new Date().toISOString();
      const updated = items.map((i) => ({ ...i, tagPrinted: true, tagPrintedAt: now, updatedAt: now }));
      await DB.bulkSave(updated);
      await refreshItems();
      SFX.save();
      showToast(`Marked ${updated.length} tag(s) as printed.`, "success");
    };

    el.querySelector("#tagPrintBtn").onclick = () => {
      if (!items.length) return;
      printTagSheet(items, layout);
    };

    el.querySelectorAll("[data-dl-id]").forEach((wrap) => {
      wrap.onclick = () => {
        const item = state.items.find((x) => x.id === wrap.dataset.dlId);
        if (!item) return;
        QR.downloadTagPng(item, state.settings);
        SFX.save();
        showToast(`Saved ${item.assetTag}_QR_Tag.png`, "success");
      };
    });
  }

  function printTagSheet(items, layout) {
    const printArea = document.getElementById("printArea");
    printArea.innerHTML = `
      <div class="print-sheet print-sheet--${esc(layout)}">
        ${items.map((it) => QR.buildTagCardHtml(it, state.settings, layout)).join("")}
      </div>
    `;
    SFX.tap();
    // Slight delay lets browser layout inline SVGs cleanly before opening print dialog
    setTimeout(() => {
      window.print();
      const unprinted = items.filter((i) => !i.tagPrinted);
      if (unprinted.length) {
        openSheet(
          "Mark Stickers as Printed?",
          `<p style="margin:0;color:var(--ink-secondary)">Did the <strong>${items.length}</strong> QR sticker(s) print successfully? Marking <strong>${unprinted.length}</strong> pending item(s) as printed helps you track which equipment still needs a label.</p>`,
          `
            <button class="btn btn-ghost" type="button" data-close>Not yet</button>
            <button class="btn btn-primary" id="confirmPrintedBtn" type="button">Mark printed</button>
          `,
          (bd) => {
            bd.querySelector("#confirmPrintedBtn").onclick = async () => {
              const now = new Date().toISOString();
              await DB.bulkSave(
                unprinted.map((i) => ({ ...i, tagPrinted: true, tagPrintedAt: now, updatedAt: now }))
              );
              closeSheet();
              await refreshItems();
              SFX.save();
              showToast(`Marked ${unprinted.length} tag(s) as printed.`, "success");
            };
          }
        );
      }
    }, 120);
  }

  // ==================== VIEW 5: REPORTS, 3D ANALYTICS & EXCEL ====================

  function renderReports() {
    const el = document.getElementById("view-reports");
    const slices = AN.groupItems(state.items, state.chartMode, state.chartMetric);
    if (state.selectedSlice >= slices.length) state.selectedSlice = -1;
    const tips = AN.buildInventoryTips(state.items, state.settings);

    el.innerHTML = `
      <div class="reports-grid">
        <div class="panel">
          <div class="card-header">
            <div>
              <h3 class="card-title">Inventory breakdown</h3>
              <p class="card-sub">Select any row or segment to inspect its share</p>
            </div>
            <div class="seg-group">
              <button class="seg-btn ${state.chartMetric === "count" ? "active" : ""}" data-metric="count" type="button">Count</button>
              <button class="seg-btn ${state.chartMetric === "value" ? "active" : ""}" data-metric="value" type="button">Value</button>
            </div>
          </div>

          <div class="chips-row">
            ${[
              ["category", "Category"],
              ["condition", "Condition"],
              ["location", "Location"],
              ["assignee", "Assigned to"]
            ].map(([m, label]) => `
              <button class="chip ${state.chartMode === m ? "active" : ""}" data-cmode="${m}" type="button">${label}</button>
            `).join("")}
          </div>

          ${AN.buildBreakdownHtml(slices, state.selectedSlice, state.chartMetric, state.settings.currencySymbol)}
        </div>

        <div style="display:flex;flex-direction:column;gap:16px">
          <div class="panel">
            <div class="card-header">
              <div>
                <h3 class="card-title">Excel export and backups</h3>
                <p class="card-sub">Creates an offline .xlsx workbook with formulas</p>
              </div>
            </div>
            <p style="margin:0 0 14px;font-size:0.8125rem;color:var(--ink-muted)">
              Includes two sheets: <strong>Equipment Inventory</strong> (all fields, auto-filter, and total <code>=SUM()</code> formula) and <strong>Summary Report</strong> (grouped totals).
            </p>
            <div style="display:flex;flex-direction:column;gap:8px">
              <button class="btn btn-primary btn-lg btn-block" id="repExportXlsx" type="button">
                <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm1 15l-2.5-3.2L10 17H8l3.5-4.5L8.3 8.5h2l2.2 3 2.2-3h2l-3.2 4 3.5 4.5H15zM13 9V3.5L18.5 9H13z"/></svg>
                Export to Excel (.xlsx)
              </button>
              <div class="report-btn-grid">
                <label class="btn btn-ghost btn-block" style="cursor:pointer">
                  Import Excel / CSV
                  <input id="repImportXlsx" type="file" accept=".xlsx,.xls,.csv" hidden />
                </label>
                <button class="btn btn-ghost btn-block" id="repExportJson" type="button">Save JSON backup</button>
              </div>
              <label class="btn btn-ghost btn-block" style="cursor:pointer">
                Restore JSON backup
                <input id="repImportJson" type="file" accept=".json,application/json" hidden />
              </label>
            </div>
          </div>

          <div class="panel">
            <div class="card-header">
              <div>
                <h3 class="card-title">Records check</h3>
                <p class="card-sub">Items that need labels, serials, or review</p>
              </div>
            </div>
            <div class="tips-list">
              ${tips.map((t) => `
                <div class="tip-item tip-${t.level}">
                  <div class="tip-lead">
                    <span class="tip-dot" aria-hidden="true"></span>
                    <div style="min-width:0">
                      <div class="tip-title">${esc(t.title)}</div>
                      <div class="tip-detail">${esc(t.detail)}</div>
                    </div>
                  </div>
                  <button class="btn btn-ghost btn-sm" data-tipact="${t.action}" type="button">${esc(t.actionLabel)}</button>
                </div>
              `).join("")}
            </div>
          </div>
        </div>
      </div>

      <div class="attribution-note">
        EquipTag QR · Developed by Robotics and Innovations-Oriented Nexus
      </div>
    `;

    el.querySelectorAll("[data-metric]").forEach((b) => {
      b.onclick = () => {
        state.chartMetric = b.dataset.metric;
        SFX.tap();
        renderReports();
      };
    });
    el.querySelectorAll("[data-cmode]").forEach((b) => {
      b.onclick = () => {
        state.chartMode = b.dataset.cmode;
        state.selectedSlice = -1;
        SFX.tap();
        renderReports();
      };
    });
    el.querySelectorAll("[data-slice]").forEach((node) => {
      node.addEventListener("click", () => {
        const idx = Number(node.getAttribute("data-slice"));
        state.selectedSlice = state.selectedSlice === idx ? -1 : idx;
        SFX.tap();
        renderReports();
      });
    });

    el.querySelector("#repExportXlsx").onclick = () => handleExportExcel();
    el.querySelector("#repExportJson").onclick = () => {
      const fn = XL.exportJsonBackup(state.items, state.settings);
      SFX.save();
      showToast(`Saved ${fn}`, "success");
    };
    el.querySelector("#repImportXlsx").onchange = handleImportSpreadsheet;
    el.querySelector("#repImportJson").onchange = handleImportJson;

    el.querySelectorAll("[data-tipact]").forEach((btn) => {
      btn.onclick = () => {
        const a = btn.dataset.tipact;
        if (a === "add") openItemForm();
        else if (a === "tags-unprinted") {
          state.tagSource = "unprinted";
          switchTab("tags");
        } else if (a === "filter-flagged") {
          state.conditionFilter = "Flagged";
          switchTab("inventory");
        } else if (a === "inventory") switchTab("inventory");
        else if (a === "scan") switchTab("scan");
        else if (a === "export") handleExportExcel();
      };
    });
  }

  // ==================== ITEM FORM, DETAIL & SINGLE QR MODALS ====================

  function openItemForm(existing = null) {
    const isEdit = Boolean(existing && existing.id);
    const cats = getCategories();
    const suggestedTag = (existing && existing.assetTag) || DB.generateAssetTag(state.settings.assetPrefix, state.items);
    let photoDataUrl = (existing && existing.photoDataUrl) || "";

    const body = `
      <form id="itemForm" class="form-grid">
        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="fBrand">Brand <span class="req">*</span></label>
            <input class="input" id="fBrand" required value="${esc(existing ? existing.brand || "" : "")}" placeholder="e.g. Epson, Dell, Canon" />
          </div>
          <div class="field">
            <label class="field-label" for="fModel">Model <span class="req">*</span></label>
            <input class="input" id="fModel" required value="${esc(existing ? existing.model || "" : "")}" placeholder="e.g. EB-X51 Projector" />
          </div>
        </div>

        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="fSerial">Serial Number <span class="req">*</span></label>
            <input class="input mono" id="fSerial" required value="${esc(existing ? existing.serialNumber || "" : "")}" placeholder="e.g. X7AK290184" />
          </div>
          <div class="field">
            <label class="field-label" for="fAssetTag">Asset Tag ID (QR Code)</label>
            <input class="input mono" id="fAssetTag" value="${esc(suggestedTag)}" placeholder="Auto-generated" />
          </div>
        </div>

        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="fDate">Date of Purchase <span class="req">*</span></label>
            <input class="input" id="fDate" type="date" required value="${esc(existing && existing.dateOfPurchase ? existing.dateOfPurchase : todayISO())}" />
          </div>
          <div class="field">
            <label class="field-label" for="fPrice">Price (${esc(state.settings.currencySymbol)}) <span class="req">*</span></label>
            <input class="input" id="fPrice" type="number" step="0.01" min="0" required value="${esc(existing && existing.price !== undefined ? existing.price : "")}" placeholder="0.00" />
          </div>
        </div>

        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="fCategory">Category</label>
            <select class="select" id="fCategory">
              ${cats.map((c) => `<option value="${esc(c)}" ${(existing && existing.category ? existing.category : "General") === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="fCondition">Condition / Status</label>
            <select class="select" id="fCondition">
              ${DB.CONDITIONS.map((c) => `<option value="${esc(c)}" ${(existing && existing.condition ? existing.condition : "Good") === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="fLocation">Location / Room</label>
            <input class="input" id="fLocation" value="${esc(existing ? existing.location || "" : "")}" placeholder="e.g. Room 204, Science Lab" />
          </div>
          <div class="field">
            <label class="field-label" for="fCustodian">Assigned to</label>
            <input class="input" id="fCustodian" value="${esc(existing ? existing.custodian || "" : "")}" placeholder="e.g. Mr. R. Santos" />
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="fNotes">Notes / Remarks</label>
          <textarea class="textarea" id="fNotes" rows="2" placeholder="Accessories, warranty details, condition notes...">${esc(existing ? existing.notes || "" : "")}</textarea>
        </div>

        <div class="field">
          <label class="field-label">Equipment Photo (Optional — auto-compressed ≤125 KB)</label>
          <div class="photo-picker">
            <div class="photo-preview" id="fPhotoPreview">
              ${photoDataUrl ? `<img src="${esc(photoDataUrl)}" alt="Preview" />` : "No Photo"}
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <label class="btn btn-ghost btn-sm" style="cursor:pointer">
                Choose / Capture Photo
                <input id="fPhotoInput" type="file" accept="image/*" capture="environment" hidden />
              </label>
              <button class="btn btn-danger btn-sm" id="fPhotoClear" type="button" ${photoDataUrl ? "" : "hidden"}>Remove</button>
            </div>
          </div>
        </div>
      </form>
    `;

    const footer = `
      <button class="btn btn-ghost" type="button" data-close>Cancel</button>
      <button class="btn btn-primary" id="fSaveBtn" type="button">${isEdit ? "Save changes" : "Save equipment"}</button>
    `;

    openSheet(isEdit ? `Edit ${existing.assetTag}` : "Add equipment", body, footer, (bd) => {
      const form = bd.querySelector("#itemForm");
      const preview = bd.querySelector("#fPhotoPreview");
      const clearBtn = bd.querySelector("#fPhotoClear");

      bd.querySelector("#fPhotoInput").onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!file) return;
        try {
          photoDataUrl = await compressImageFile(file, 125 * 1024);
          preview.innerHTML = `<img src="${esc(photoDataUrl)}" alt="Preview" />`;
          clearBtn.hidden = false;
          SFX.tap();
        } catch (err) {
          SFX.error();
          showToast(err.message || "Could not process photo.", "error");
        }
      };

      clearBtn.onclick = () => {
        photoDataUrl = "";
        preview.innerHTML = "No Photo";
        clearBtn.hidden = true;
      };

      bd.querySelector("#fSaveBtn").onclick = async () => {
        if (!form.reportValidity()) return;
        const input = {
          ...(isEdit ? existing : {}),
          brand: bd.querySelector("#fBrand").value,
          model: bd.querySelector("#fModel").value,
          serialNumber: bd.querySelector("#fSerial").value,
          assetTag: bd.querySelector("#fAssetTag").value,
          dateOfPurchase: bd.querySelector("#fDate").value,
          price: bd.querySelector("#fPrice").value,
          category: bd.querySelector("#fCategory").value,
          condition: bd.querySelector("#fCondition").value,
          location: bd.querySelector("#fLocation").value,
          custodian: bd.querySelector("#fCustodian").value,
          notes: bd.querySelector("#fNotes").value,
          photoDataUrl
        };

        const item = DB.normalizeItem(input, state.items, state.settings.assetPrefix);

        // Warn on duplicate assetTag when adding a new record
        const dupTag = state.items.find(
          (i) => i.id !== item.id && i.assetTag.toUpperCase() === item.assetTag.toUpperCase()
        );
        if (dupTag) {
          SFX.error();
          showToast(`Asset Tag ${item.assetTag} already exists. Please use a unique tag.`, "error");
          return;
        }

        await DB.saveItem(item);
        closeSheet();
        await refreshItems();
        SFX.save();
        showToast(isEdit ? `Updated ${item.assetTag}` : `Added ${item.assetTag} — QR tag ready!`, "success");
        if (!isEdit) openSingleQrModal(item);
      };
    });
  }

  function openItemDetail(item) {
    const title = [item.brand, item.model].filter(Boolean).join(" ").trim() || "Equipment";
    const qrSvg = QR.renderQrSvg(DB.encodeQrPayload(item), { size: 128, ecLevel: "M", quiet: 2 });

    const body = `
      <div class="detail-hero">
        <div class="detail-qr-box">${qrSvg}</div>
        <div style="flex:1;min-width:180px">
          <div class="mono" style="color:var(--accent-ink);font-size:0.8125rem;font-weight:700">${esc(item.assetTag)}</div>
          <h3 style="margin:3px 0 8px;font-size:1.1875rem;color:var(--ink)">${esc(title)}</h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span class="badge ${conditionBadgeClass(item.condition)}">${esc(item.condition)}</span>
            <span class="badge ${item.tagPrinted ? "badge-violet" : "badge-muted"}">${item.tagPrinted ? "Sticker Printed" : "Not Yet Printed"}</span>
          </div>
        </div>
        ${item.photoDataUrl ? `<img src="${esc(item.photoDataUrl)}" alt="${esc(title)}" style="width:92px;height:92px;object-fit:cover;border-radius:8px;border:1px solid var(--border)" />` : ""}
      </div>

      <table class="detail-table">
        <tr><td>Brand</td><td><strong>${esc(item.brand || "—")}</strong></td></tr>
        <tr><td>Model</td><td><strong>${esc(item.model || "—")}</strong></td></tr>
        <tr><td>Serial Number</td><td class="mono">${esc(item.serialNumber || "—")}</td></tr>
        <tr><td>Date of Purchase</td><td>${esc(formatDate(item.dateOfPurchase))}</td></tr>
        <tr><td>Price</td><td><strong>${esc(formatMoneyExact(item.price, state.settings.currencySymbol))}</strong> (${esc(state.settings.currency || "PHP")})</td></tr>
        <tr><td>Category</td><td>${esc(item.category || "General")}</td></tr>
        <tr><td>Location / Room</td><td>${esc(item.location || "—")}</td></tr>
        <tr><td>Assigned to</td><td><strong>${esc(item.custodian || "Unassigned")}</strong></td></tr>
        <tr><td>Last Checked</td><td>${esc(item.lastCheckedAt ? formatDateTime(item.lastCheckedAt) : "Not yet scanned")}</td></tr>
        <tr><td>Updated</td><td>${esc(formatDateTime(item.updatedAt))}</td></tr>
        ${item.notes ? `<tr><td>Notes</td><td>${esc(item.notes)}</td></tr>` : ""}
      </table>
    `;

    const footer = `
      <div class="detail-footer">
        <button class="btn btn-danger hold-btn detail-delete" id="detDeleteBtn" type="button"><span>Hold to delete</span></button>
        <button class="btn btn-ghost" id="detDupBtn" type="button">Duplicate</button>
        <button class="btn btn-ghost" id="detQrBtn" type="button">QR tag PNG</button>
        <button class="btn btn-ghost" id="detCheckBtn" type="button">Mark checked</button>
        <button class="btn btn-primary detail-primary" id="detEditBtn" type="button">Edit equipment</button>
      </div>
    `;

    openSheet("Equipment details", body, footer, (bd) => {
      bd.querySelector("#detEditBtn").onclick = () => openItemForm(item);
      bd.querySelector("#detQrBtn").onclick = () => openSingleQrModal(item);
      bd.querySelector("#detDupBtn").onclick = () => {
        const copy = {
          ...item,
          id: undefined,
          assetTag: DB.generateAssetTag(state.settings.assetPrefix, state.items),
          serialNumber: "",
          tagPrinted: false,
          tagPrintedAt: "",
          lastCheckedAt: ""
        };
        openItemForm(copy);
      };
      bd.querySelector("#detCheckBtn").onclick = async () => {
        item.lastCheckedAt = new Date().toISOString();
        item.updatedAt = item.lastCheckedAt;
        await DB.saveItem(item);
        await refreshItems(false);
        SFX.save();
        showToast(`${item.assetTag} marked checked!`, "success");
        openItemDetail(item);
      };
      bindHoldToConfirm(bd.querySelector("#detDeleteBtn"), async () => {
        await DB.deleteItem(item.id);
        state.selectedIds.delete(item.id);
        closeSheet();
        await refreshItems();
        SFX.warn();
        showToast(`Deleted ${item.assetTag}`, "warn");
      });
    });
  }

  function openSingleQrModal(item) {
    const layout = state.settings.tagLayout || "medium";
    const body = `
      <div style="background:var(--surface-subtle);border:1px solid var(--border);padding:18px;border-radius:var(--radius-control);display:flex;justify-content:center">
        <div style="width:100%;max-width:340px">
          ${QR.buildTagCardHtml(item, state.settings, "large")}
        </div>
      </div>
      <p style="margin:12px 0 0;font-size:0.8125rem;color:var(--ink-muted);text-align:center">
        Encoded QR payload: <code class="mono" style="color:var(--accent-ink);font-weight:600">${esc(DB.encodeQrPayload(item))}</code><br/>
        Editing details later never invalidates this printed sticker.
      </p>
    `;
    const footer = `
      <button class="btn btn-ghost" type="button" id="sqPrintBtn">Print tag</button>
      <button class="btn btn-primary" id="sqPngBtn" type="button">Download PNG</button>
    `;

    openSheet(`QR Tag — ${item.assetTag}`, body, footer, (bd) => {
      bd.querySelector("#sqPngBtn").onclick = () => {
        QR.downloadTagPng(item, state.settings);
        SFX.save();
        showToast(`Saved ${item.assetTag}_QR_Tag.png`, "success");
      };
      bd.querySelector("#sqPrintBtn").onclick = () => {
        closeSheet();
        printTagSheet([item], layout);
      };
    });
  }

  // ==================== SETTINGS & ABOUT MODAL ====================

  function openSettingsModal() {
    const s = state.settings;
    const body = `
      <div class="form-grid">
        <div class="field">
          <label class="field-label" for="sSchool">School / Office Name (shown on QR stickers & Excel report)</label>
          <input class="input" id="sSchool" value="${esc(s.schoolName)}" placeholder="e.g. San Pedro National High School" />
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="sPrefix">Asset Tag Prefix</label>
            <input class="input mono" id="sPrefix" maxlength="6" value="${esc(s.assetPrefix)}" placeholder="EQ" />
          </div>
          <div class="field">
            <label class="field-label" for="sCurrency">Currency</label>
            <select class="select" id="sCurrency">
              ${Object.entries(window.EQ_UTILS.CURRENCY_MAP).map(([code, sym]) => `
                <option value="${code}" ${s.currency === code ? "selected" : ""}>${code} (${sym})</option>
              `).join("")}
            </select>
          </div>
        </div>

        <label class="checkbox-row">
          <input type="checkbox" id="sSfx" ${s.sfxEnabled !== false ? "checked" : ""} />
          <span>Play sound effects on scan and save</span>
        </label>

        <hr style="border:none;border-top:1px solid var(--border);margin:4px 0"/>

        <div class="setting-row">
          <div>
            <div style="font-size:0.84375rem;font-weight:600;color:var(--ink)">Sample data</div>
            <div style="font-size:0.75rem;color:var(--ink-muted)">Add 6 school items for testing</div>
          </div>
          <button class="btn btn-ghost btn-sm" id="sLoadDemoBtn" type="button">Load samples</button>
        </div>

        <div class="setting-row">
          <div>
            <div style="font-size:0.84375rem;font-weight:600;color:var(--danger)">Danger zone</div>
            <div style="font-size:0.75rem;color:var(--ink-muted)">Erase all ${state.items.length} local item(s)</div>
          </div>
          <button class="btn btn-danger btn-sm hold-btn" id="sClearAllBtn" type="button"><span>Hold to clear all</span></button>
        </div>

        <div style="margin-top:6px;padding:12px;border-radius:var(--radius-control);background:var(--surface-subtle);border:1px solid var(--border);font-size:0.8125rem;color:var(--ink-secondary)">
          <strong style="color:var(--ink)">EquipTag QR v1.4</strong> — Offline school inventory ledger<br/>
          All equipment records, photos, QR tags, scanning, and Excel exports stay locally on this device. Export an Excel or JSON backup periodically for safekeeping.<br/>
          <span style="display:block;margin-top:6px;color:var(--ink-muted)">Developed by Robotics and Innovations-Oriented Nexus</span>
        </div>
      </div>
    `;

    const footer = `
      <button class="btn btn-ghost" type="button" data-close>Cancel</button>
      <button class="btn btn-primary" id="sSaveBtn" type="button">Save settings</button>
    `;

    openSheet("Settings and about", body, footer, (bd) => {
      bd.querySelector("#sSaveBtn").onclick = () => {
        const cur = bd.querySelector("#sCurrency").value;
        state.settings = saveSettings({
          ...state.settings,
          schoolName: bd.querySelector("#sSchool").value.trim() || "School Property Office",
          assetPrefix: bd.querySelector("#sPrefix").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || "EQ",
          currency: cur,
          currencySymbol: window.EQ_UTILS.CURRENCY_MAP[cur] || "₱",
          sfxEnabled: bd.querySelector("#sSfx").checked
        });
        SFX.setEnabled(state.settings.sfxEnabled);
        updateHeaderSchool();
        closeSheet();
        renderCurrentTab();
        SFX.save();
        showToast("Settings saved.", "success");
      };

      bd.querySelector("#sLoadDemoBtn").onclick = async () => {
        closeSheet();
        await loadSampleData();
      };

      bindHoldToConfirm(bd.querySelector("#sClearAllBtn"), async () => {
        await DB.clearAll();
        state.selectedIds.clear();
        closeSheet();
        await refreshItems();
        SFX.warn();
        showToast("All local inventory records cleared.", "warn");
      });
    });
  }

  // ==================== EXPORT, IMPORT & SAMPLES ====================

  function handleExportExcel(subset = null, suffix = "") {
    const list = Array.isArray(subset) ? subset : state.items;
    if (!list.length) {
      SFX.warn();
      showToast("Add at least one equipment item before exporting.", "warn");
      return;
    }
    try {
      const fn = XL.exportToXlsx(list, state.settings, suffix);
      SFX.save();
      showToast(`Exported ${fn}`, "success");
    } catch (err) {
      SFX.error();
      showToast(err.message || "Excel export failed.", "error");
    }
  }

  async function handleImportSpreadsheet(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const rows = XL.parseSpreadsheetBuffer(buf);
      if (!rows.length) {
        SFX.warn();
        showToast("No valid equipment rows found in that file.", "warn");
        return;
      }
      const existingTags = new Set(state.items.map((i) => i.assetTag.toUpperCase()));
      const tempList = [...state.items];
      const toSave = [];
      for (const raw of rows) {
        const norm = DB.normalizeItem(raw, tempList, state.settings.assetPrefix);
        // Avoid duplicating existing Asset Tags cleanly
        if (existingTags.has(norm.assetTag.toUpperCase())) {
          const match = state.items.find((i) => i.assetTag.toUpperCase() === norm.assetTag.toUpperCase());
          if (match) norm.id = match.id;
        }
        existingTags.add(norm.assetTag.toUpperCase());
        tempList.push(norm);
        toSave.push(norm);
      }
      await DB.bulkSave(toSave);
      await refreshItems();
      SFX.save();
      showToast(`Imported ${toSave.length} record(s) from ${file.name}.`, "success");
    } catch (err) {
      SFX.error();
      showToast(err.message || "Could not import spreadsheet.", "error");
    }
  }

  async function handleImportJson(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [];
      if (!list.length) {
        SFX.warn();
        showToast("Backup file contains no equipment records.", "warn");
        return;
      }
      const normalized = list.map((it) => DB.normalizeItem(it, state.items, state.settings.assetPrefix));
      await DB.bulkSave(normalized);
      await refreshItems();
      SFX.save();
      showToast(`Restored ${normalized.length} record(s) from backup.`, "success");
    } catch (err) {
      SFX.error();
      showToast("Invalid JSON backup file.", "error");
    }
  }

  async function loadSampleData() {
    const samples = DB.createSampleItems(state.settings.assetPrefix);
    await DB.bulkSave(samples);
    await refreshItems();
    SFX.save();
    showToast(`Loaded ${samples.length} sample school equipment items.`, "success");
  }

  async function refreshItems(reRender = true) {
    state.items = await DB.getAllItems();
    if (reRender) renderCurrentTab();
  }

  // ==================== PWA INSTALL, SERVICE WORKER & BOOT ====================

  function isStandalone() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function setupInstallButton() {
    const btn = document.getElementById("installBtn");
    if (isStandalone()) {
      btn.hidden = true;
      return;
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      btn.hidden = false;
    });

    window.addEventListener("appinstalled", () => {
      state.deferredInstallPrompt = null;
      btn.hidden = true;
      SFX.save();
      showToast("EquipTag QR installed on your device!", "success");
    });

    // Show Install helper on iOS/other browsers that don't emit beforeinstallprompt
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIOS && !isStandalone()) {
      btn.hidden = false;
    }

    btn.onclick = async () => {
      SFX.tap();
      if (state.deferredInstallPrompt) {
        state.deferredInstallPrompt.prompt();
        const choice = await state.deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          btn.hidden = true;
        }
        state.deferredInstallPrompt = null;
      } else {
        openSheet(
          "Install EquipTag QR",
          `
            <p style="margin-top:0;color:var(--ink-secondary)">Install this app on your tablet home screen for full-screen offline use:</p>
            <ol style="padding-left:20px;line-height:1.7">
              <li><strong>Android Chrome / Edge:</strong> Tap the browser menu (⋮) and choose <em>Install app</em> or <em>Add to Home screen</em>.</li>
              <li><strong>iPad / iPhone Safari:</strong> Tap the <em>Share</em> icon, then choose <em>Add to Home Screen</em>.</li>
            </ol>
          `,
          `<button class="btn btn-primary" type="button" data-close>Got it</button>`
        );
      }
    };
  }

  async function init() {
    // Bind persistent shell controls
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    document.getElementById("headerAddBtn").onclick = () => openItemForm();
    document.getElementById("railAddBtn").onclick = () => openItemForm();
    document.getElementById("settingsBtn").onclick = openSettingsModal;

    // Close modal on backdrop tap or Escape
    document.getElementById("sheetBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "sheetBackdrop") closeSheet();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !document.getElementById("sheetBackdrop").hidden) {
        closeSheet();
      }
    });

    window.addEventListener("online", updateNetworkPill);
    window.addEventListener("offline", updateNetworkPill);
    updateNetworkPill();
    updateHeaderSchool();
    setupInstallButton();

    // Request persistent storage so Android Chrome does not evict IndexedDB/cache (Guidebook Ch. 09)
    if (navigator.storage && typeof navigator.storage.persist === "function") {
      navigator.storage.persist().catch(() => {});
    }

    // Register Service Worker
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch((err) => {
          console.warn("SW registration skipped:", err);
        });
      });
    }

    try {
      await DB.openDB();
      state.items = await DB.getAllItems();
    } catch (err) {
      showToast(err.message || "Local database unavailable.", "error", 5000);
    }

    renderHome();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
