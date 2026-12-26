# EquipTag QR — School Equipment Inventory PWA

Offline-first Android tablet Progressive Web App for school equipment inventory management:

- **Store equipment records locally (IndexedDB):** Brand, Model, Serial Number, Date of Purchase, Price, plus optional Asset Tag ID, Category, Location/Room, Custodian, Condition, compressed Photo (≤125 KB), and Notes.
- **Generate printable QR inventory tags:** A4 grids (`2×3`, `2×5`, `3×8`), `50×30mm` thermal labels, and standalone high-DPI PNG tag downloads.
- **Scan QR codes offline:** Live tablet camera scanner (`BarcodeDetector` with bundled `jsQR` fallback), **Scan from Photo**, and manual Asset Tag / Serial Number lookup.
- **Export to MS Excel (`.xlsx`) offline:** Two-sheet formatted workbook (`Equipment Inventory` with auto-filter & `=SUM()` formula + `Summary Report`), Excel/CSV import, and JSON backup/restore.
- **3D Inventory Breakdown & Care Tips:** Zero-library extruded 3D SVG pie chart by Category, Condition, or Location.

## Live App

Open on an Android tablet over HTTPS and tap **Install** for full-screen offline use:
`https://rionmartin99.github.io/equiptag-qr/`

## Local Testing

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080` in Chrome.

---

Developed by Robotics and Innovations-Oriented Nexus
