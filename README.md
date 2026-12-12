# TerraMon — TerraDex Field Scanner PWA

**TerraMon** is a zero-build, mobile-first Progressive Web App (PWA) designed like a sleek field-scanner handheld device (**TerraDex**). Capture real-world plants, insects, birds, reptiles, amphibians, and mammals via camera or upload, identify them with the public [iNaturalist API](https://api.inaturalist.org/v1/docs/), synthesize deterministic collectible trading cards stored offline in IndexedDB, assemble a 3-TerraMon squad, and battle wild local AI bosses in a turn-based 3v3 arena.

## Features

- **Optical Capture & Canvas Compression**: Separate **Take Photo** (rear camera via `capture="environment"`) and **Upload Photo** (photo library/files) buttons that automatically resize and compress photos on an HTML5 `<canvas>` (max `600px` wide, JPEG `0.8` quality) with instant pixel-variance blank/flat photo detection.
- **On-Device AI Computer Vision (Zero API Keys, Zero Accounts)**:
  - Runs `Xenova/clip-vit-base-patch32` (`q8` quantized ONNX via `@huggingface/transformers` v3) locally inside a dedicated Web Worker (`js/vision-worker.js`) using single-threaded WASM for GitHub Pages compatibility and browser Cache Storage for offline trail use (can be pre-downloaded on home Wi-Fi in Settings).
  - **Stage 1 Anti-Cheat & Group Gate**: Distinguishes real wildlife (`Aves`, `Insecta`, `Plantae`, `Fungi`, `Reptilia`, `Arachnida`, `Amphibia`, `Mammalia`) from blank walls, indoor rooms, screens, selfies, and toys.
  - **Stage 2 Local Species Ranking**: Scores the photo against live local iNaturalist species in the detected biological group (with a 50-species built-in offline wildlife catalog fallback).
  - **Soft Verified Mode**: AI-verified captures earn a **`✓ VERIFIED • +20% XP`** badge on their card and **+20% Bonus Battle XP**, while manual search remains available as fallback.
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
  - Stores captured cards, compressed photos, CV verification status, battle statistics, cached radar species, and active 3-TerraMon squad in `TerraMonDB` (IndexedDB).
  - Full **JSON Export / Import** backup (merge or replace) in Settings.
- **Turn-Based 3v3 Battle Arena**:
  - Paced turn-by-turn combat with opponent action telegraphs, live action banner, animated HP bars, tactical switching, monospace battle log, and persistent XP / Level-Up progression (+20% XP for CV Verified specimens).
  - Type Effectiveness Matrix: `Flora > Aqua > Terra > Air > Flora`, and `Venom > Flora & Terra`.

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
│   ├── constants.js    # Elemental types, type chart, rarity tiers, move pools, offline wildlife catalog
│   ├── generator.js    # Deterministic card synthesis, blank-photo analyzer & canvas JPEG compressor
│   ├── db.js           # IndexedDB persistence + JSON backup export/import
│   ├── inat.js         # Public iNaturalist v1 API client + Geolocation helper
│   ├── vision.js       # On-device CV manager coordinating worker + iNaturalist candidates
│   ├── vision-worker.js# Web Worker running quantized CLIP zero-shot classification locally
│   ├── battle.js       # Paced 3v3 turn-based battle engine & XP progression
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
