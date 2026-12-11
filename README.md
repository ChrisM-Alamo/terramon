# TerraMon — TerraDex Field Scanner PWA

**TerraMon** is a zero-build, mobile-first Progressive Web App (PWA) designed like a sleek field-scanner handheld device (**TerraDex**). Capture real-world plants, insects, birds, reptiles, amphibians, and mammals via camera or upload, identify them with the public [iNaturalist API](https://api.inaturalist.org/v1/docs/), synthesize deterministic collectible trading cards stored offline in IndexedDB, assemble a 3-TerraMon squad, and battle wild local AI bosses in a turn-based 3v3 arena.

## Features

- **Optical Capture & Canvas Compression**: Native mobile camera trigger (`<input type="file" accept="image/*" capture="environment">`) that automatically resizes and compresses photos on an HTML5 `<canvas>` (max `600px` wide, JPEG `0.8` quality) for lightweight offline storage.
- **iNaturalist Species Search & Nearby Wild Radar**:
  - Fast debounced autocomplete via `https://api.inaturalist.org/v1/taxa/autocomplete`
  - GPS-powered **Nearby Wild Radar** via `https://api.inaturalist.org/v1/observations/species_counts`
- **Deterministic TerraMon Card Generator**:
  - **Rarity Tier** inversely scaled to global `observations_count` (`Common`, `Uncommon`, `Rare`, `Epic`, `Mythic`)
  - **Elemental Type** mapped from `iconic_taxon_name`:
    - `Aves` / `Insecta` → **Air** (sky blue)
    - `Plantae` / `Fungi` → **Flora** (emerald green)
    - `Reptilia` / `Arachnida` → **Venom** (violet)
    - `Amphibia` / `Actinopterygii` / `Mollusca` → **Aqua** (teal)
    - `Mammalia` → **Terra** (amber)
    - Fallback → **Wild** (slate)
  - **Seeded Base Stats** (`HP`, `ATK`, `DEF`, `SPD`) and **2 Thematic Moves** (1 primary elemental strike + 1 tactical/buff move) deterministically derived from `taxon_id`.
- **Offline-First IndexedDB Persistence & JSON Backup**:
  - Stores captured cards, compressed photos, battle statistics, cached radar species, and active 3-TerraMon squad in `TerraMonDB` (IndexedDB).
  - Full **JSON Export / Import** backup (merge or replace) in Settings.
- **Turn-Based 3v3 Battle Arena**:
  - Pit your active 3-TerraMon squad against **Local Wild Patrol** or **Apex Boss Raid** teams generated from local iNaturalist species (with authentic offline reserve bosses if disconnected).
  - Type Effectiveness Matrix: `Flora > Aqua > Terra > Air > Flora`, and `Venom > Flora & Terra`.
  - Animated HP bars, stat buff/debuff indicators, tactical switching, monospace battle log, and persistent XP / Level-Up progression.

## Project Structure

```text
terramon/
├── index.html          # Mobile-first TerraDex PWA shell
├── manifest.json       # Web App Manifest (GitHub Pages relative paths)
├── sw.js               # Offline-first service worker
├── .nojekyll           # Clean static serving on GitHub Pages
├── css/
│   └── styles.css      # Slate-dark (#0F172A) TerraDex hardware styling
├── js/
│   ├── constants.js    # Elemental types, type chart, rarity tiers, move pools, fallback species
│   ├── generator.js    # Deterministic card synthesis + HTML5 canvas JPEG compressor
│   ├── db.js           # IndexedDB persistence + JSON backup export/import
│   ├── inat.js         # Public iNaturalist v1 API client + Geolocation helper
│   ├── battle.js       # 3v3 turn-based battle engine & XP progression
│   ├── ui.js           # Collectible card, TerraDex grid, and battle HUD renderers
│   └── app.js          # Main PWA controller
└── icons/
    ├── icon.svg
    ├── icon-192.png
    ├── icon-512.png
    └── icon-maskable-512.png
```

## Run Locally

No build step or bundler is required. Serve with any static HTTP server:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Deploy to GitHub Pages

1. Push this repository to GitHub.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select `main` and `/ (root)`, and click **Save**.
4. All asset, manifest, and service worker URLs use relative paths (`./`), so TerraMon works out of the box at `https://<username>.github.io/<repo>/`.
