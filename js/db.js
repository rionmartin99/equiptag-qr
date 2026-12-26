/* EquipTag QR — Offline IndexedDB Storage Engine (school_equip_db_v1)
 * Completely local, zero server required. Stores equipment records & compressed JPEG photos.
 */
(function (global) {
  "use strict";

  const DB_NAME = "school_equip_db_v1";
  const DB_VERSION = 1;
  const STORE_ITEMS = "equipment";
  const QR_PREFIX = "EQUIP:";

  const DEFAULT_CATEGORIES = [
    "Computers & IT",
    "Audio-Visual",
    "Office Equipment",
    "Laboratory Gear",
    "Furniture & Fixtures",
    "HVAC & Appliances",
    "Sports & PE",
    "Tools & Maintenance",
    "General"
  ];

  const CONDITIONS = [
    "Good",
    "Fair",
    "Needs Repair",
    "For Disposal",
    "Missing"
  ];

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error("IndexedDB is not supported on this browser."));
        return;
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_ITEMS)) {
          const store = db.createObjectStore(STORE_ITEMS, { keyPath: "id" });
          store.createIndex("assetTag", "assetTag", { unique: false });
          store.createIndex("serialNumber", "serialNumber", { unique: false });
          store.createIndex("category", "category", { unique: false });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB."));
    });
    return dbPromise;
  }

  function makeId() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return "eq_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 9);
  }

  function generateAssetTag(prefix, items) {
    const cleanPrefix = String(prefix || "EQ")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 6) || "EQ";
    const year = new Date().getFullYear();
    const head = `${cleanPrefix}-${year}-`;
    let maxNum = 0;
    for (const it of items || []) {
      const tag = String(it.assetTag || "").toUpperCase();
      if (tag.startsWith(head)) {
        const n = parseInt(tag.slice(head.length), 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    return head + String(maxNum + 1).padStart(4, "0");
  }

  function encodeQrPayload(item) {
    const tag = String((item && item.assetTag) || "").trim().toUpperCase();
    return QR_PREFIX + tag;
  }

  function parseQrPayload(raw) {
    const text = String(raw == null ? "" : raw).trim();
    if (!text) return { raw: "", key: "", isPrefixed: false };
    if (/^EQUIP:/i.test(text)) {
      return {
        raw: text,
        key: text.slice(6).trim().toUpperCase(),
        isPrefixed: true
      };
    }
    // Support JSON payloads if ever scanned externally
    if (text.startsWith("{") && text.endsWith("}")) {
      try {
        const obj = JSON.parse(text);
        const candidate = obj.assetTag || obj.tag || obj.serialNumber || obj.serial || obj.id || "";
        if (candidate) {
          return {
            raw: text,
            key: String(candidate).trim().toUpperCase(),
            isPrefixed: false
          };
        }
      } catch (_) {}
    }
    return {
      raw: text,
      key: text.toUpperCase(),
      isPrefixed: false
    };
  }

  function findItemByQr(items, raw) {
    const parsed = parseQrPayload(raw);
    if (!parsed.key) return null;
    const key = parsed.key;
    // 1. Exact assetTag match
    let hit = items.find((i) => String(i.assetTag || "").trim().toUpperCase() === key);
    if (hit) return hit;
    // 2. Exact serialNumber match
    hit = items.find((i) => String(i.serialNumber || "").trim().toUpperCase() === key);
    if (hit) return hit;
    // 3. Exact id match
    hit = items.find((i) => String(i.id || "").trim().toUpperCase() === key);
    return hit || null;
  }

  function normalizeItem(input, existingItems, prefix) {
    const now = new Date().toISOString();
    const assetTag = String(input.assetTag || "")
      .trim()
      .toUpperCase() || generateAssetTag(prefix, existingItems || []);
    const cond = CONDITIONS.includes(input.condition) ? input.condition : "Good";
    const priceNum = global.EQ_UTILS
      ? global.EQ_UTILS.parsePrice(input.price)
      : Math.max(0, Number(input.price) || 0);

    return {
      id: input.id || makeId(),
      assetTag,
      brand: String(input.brand || "").trim(),
      model: String(input.model || "").trim(),
      serialNumber: String(input.serialNumber || "").trim(),
      dateOfPurchase: String(input.dateOfPurchase || "").trim(),
      price: priceNum,
      category: String(input.category || "General").trim() || "General",
      location: String(input.location || "").trim(),
      custodian: String(input.custodian || "").trim(),
      condition: cond,
      notes: String(input.notes || "").trim(),
      photoDataUrl: String(input.photoDataUrl || ""),
      tagPrinted: Boolean(input.tagPrinted),
      tagPrintedAt: String(input.tagPrintedAt || ""),
      lastCheckedAt: String(input.lastCheckedAt || ""),
      createdAt: input.createdAt || now,
      updatedAt: now
    };
  }

  async function getAllItems() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ITEMS, "readonly");
      const req = tx.objectStore(STORE_ITEMS).getAll();
      req.onsuccess = () => {
        const list = req.result || [];
        list.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function saveItem(item) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ITEMS, "readwrite");
      const req = tx.objectStore(STORE_ITEMS).put(item);
      req.onsuccess = () => resolve(item);
      req.onerror = () => reject(req.error);
    });
  }

  async function bulkSave(items) {
    if (!items || !items.length) return 0;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ITEMS, "readwrite");
      const store = tx.objectStore(STORE_ITEMS);
      for (const it of items) {
        store.put(it);
      }
      tx.oncomplete = () => resolve(items.length);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteItem(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ITEMS, "readwrite");
      tx.objectStore(STORE_ITEMS).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function bulkDelete(ids) {
    if (!ids || !ids.length) return 0;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ITEMS, "readwrite");
      const store = tx.objectStore(STORE_ITEMS);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve(ids.length);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clearAll() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ITEMS, "readwrite");
      tx.objectStore(STORE_ITEMS).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  function createSampleItems(prefix) {
    const year = new Date().getFullYear();
    const p = String(prefix || "EQ").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "EQ";
    const now = new Date().toISOString();
    const samples = [
      {
        brand: "Epson",
        model: "EB-X51 XGA Projector",
        serialNumber: "X7AK290184",
        dateOfPurchase: `${year}-01-18`,
        price: 24500,
        category: "Audio-Visual",
        location: "Room 204 - AVR",
        custodian: "Mr. R. Santos",
        condition: "Good",
        notes: "Includes HDMI cable, remote, and carrying bag.",
        tagPrinted: true,
        tagPrintedAt: now,
        lastCheckedAt: now
      },
      {
        brand: "Dell",
        model: "Latitude 5440 Laptop",
        serialNumber: "DL5440-8839K2",
        dateOfPurchase: `${year}-03-04`,
        price: 48900,
        category: "Computers & IT",
        location: "Faculty Office",
        custodian: "Ms. M. Reyes",
        condition: "Good",
        notes: "Core i5, 16GB RAM, 512GB SSD.",
        tagPrinted: true,
        tagPrintedAt: now,
        lastCheckedAt: now
      },
      {
        brand: "Canon",
        model: "PIXMA G3020 Printer",
        serialNumber: "CNG3020-44109",
        dateOfPurchase: `${year}-05-12`,
        price: 9995,
        category: "Office Equipment",
        location: "Registrar Office",
        custodian: "Mrs. L. Cruz",
        condition: "Fair",
        notes: "Ink tank refills stored in bottom cabinet.",
        tagPrinted: false,
        tagPrintedAt: "",
        lastCheckedAt: ""
      },
      {
        brand: "Panasonic",
        model: "CW-XU1221VPH Inverter AC",
        serialNumber: "PN-AC-771204",
        dateOfPurchase: `${year - 1}-11-22`,
        price: 28500,
        category: "HVAC & Appliances",
        location: "Computer Lab 1",
        custodian: "Engr. J. Mendoza",
        condition: "Needs Repair",
        notes: "Scheduled for filter cleaning and coolant check.",
        tagPrinted: false,
        tagPrintedAt: "",
        lastCheckedAt: ""
      },
      {
        brand: "Olympus",
        model: "CX23 Compound Microscope",
        serialNumber: "OLM-CX23-5591",
        dateOfPurchase: `${year - 1}-08-09`,
        price: 36000,
        category: "Laboratory Gear",
        location: "Science Lab B",
        custodian: "Dr. A. Bautista",
        condition: "Good",
        notes: "Binocular head with LED illuminator.",
        tagPrinted: true,
        tagPrintedAt: now,
        lastCheckedAt: ""
      },
      {
        brand: "TP-Link",
        model: "Archer AX53 Wi-Fi 6 Router",
        serialNumber: "TPL-AX53-00291",
        dateOfPurchase: `${year}-07-02`,
        price: 3490,
        category: "Computers & IT",
        location: "Library Ceiling Rack",
        custodian: "IT Coordinator",
        condition: "Good",
        notes: "Primary access point for library study area.",
        tagPrinted: false,
        tagPrintedAt: "",
        lastCheckedAt: now
      }
    ];

    return samples.map((s, idx) => ({
      id: makeId(),
      assetTag: `${p}-${year}-${String(idx + 1).padStart(4, "0")}`,
      brand: s.brand,
      model: s.model,
      serialNumber: s.serialNumber,
      dateOfPurchase: s.dateOfPurchase,
      price: s.price,
      category: s.category,
      location: s.location,
      custodian: s.custodian,
      condition: s.condition,
      notes: s.notes,
      photoDataUrl: "",
      tagPrinted: s.tagPrinted,
      tagPrintedAt: s.tagPrintedAt,
      lastCheckedAt: s.lastCheckedAt,
      createdAt: now,
      updatedAt: now
    }));
  }

  global.EQ_DB = {
    DB_NAME,
    QR_PREFIX,
    DEFAULT_CATEGORIES,
    CONDITIONS,
    openDB,
    makeId,
    generateAssetTag,
    encodeQrPayload,
    parseQrPayload,
    findItemByQr,
    normalizeItem,
    getAllItems,
    saveItem,
    bulkSave,
    deleteItem,
    bulkDelete,
    clearAll,
    createSampleItems
  };
})(typeof window !== "undefined" ? window : globalThis);
