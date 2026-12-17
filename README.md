# OpenTrain

A local-first, dual-mode interactive chess opening and tactical pattern trainer built with React, TypeScript, Vite, `chessground`, `chess.js`, `@mliebelt/pgn-parser`, and client-side Stockfish 16 WASM.

## Included Openings

- **Smith-Morra Gambit** (`1. e4 c5 2. d4 cxd4 3. c3`) — 19 repertoire chapters, 221 attack-pattern puzzles
- **King's Gambit** (`1. e4 e5 2. f4`) — 32 repertoire chapters, 139 attack-pattern puzzles

## Features

### 1. Opening SRS (Spaced-Repetition Repertoire Trainer)
- **Transposition-Aware Graph:** Parses multi-chapter PGN studies into a directed graph keyed by normalized 4-field FENs so transpositions merge automatically.
- **FSRS-4.5 Scheduler:** Tracks `stability`, `difficulty`, `reps`, `lapses`, and `due_date` per White move card, gating deeper plies until shallow parent nodes are learned.
- **Smart Coaching:**
  - Plays leading moves up to the target position (with a jump-to-target option)
  - Weights Black's branching toward due/new subtrees and `?`/`??` trap sidelines
  - Detects alternative repertoire moves from other chapters without penalizing the card
  - Terminates forced repetition-draw lines cleanly
  - Displays per-card status badges (`New Card`, `Learning`, `Relearning`, `Review`)

### 2. Attack Patterns Trainer
- **Filterable Drills:** Filter puzzles by attacking motif or opening tabiya.
- **Strict Scoring:** Only puzzles solved without hints, Show Answer, or wrong moves count as **Solved**; assisted or multi-attempt puzzles are tracked under **Missed** for dedicated review.
- **Adjustable Opening Replay:** Replay the game moves leading to the trigger position at `Slow (800ms)`, `Normal (550ms)`, or `Fast (250ms)` with a `Skip to Trigger` option.

### 3. Explore with Stockfish & Local Persistence
- **Client-Side Stockfish 16 NNUE (Single-Threaded WASM):** Runs in a Web Worker with `MultiPV=2` evaluation, best-move green arrows, optional null-move opponent threat red arrows (**Show Threat**), and full interactive move-history navigation (`|<`, `<`, `>`, `>|`, and `ArrowLeft`/`ArrowRight`).
- **Zero-Backend Persistence:** Progress and settings are stored per opening in `localStorage` with JSON **Export** and **Import** backup buttons.

## Project Structure

```text
OpenTrain/
├── public/
│   ├── openings/
│   │   ├── manifest.json          # Opening registry
│   │   ├── smith-morra/           # repertoire.pgn, puzzles.json, attack_database.pgn
│   │   └── kings-gambit/          # repertoire.pgn, puzzles.json, attack_database.pgn
│   └── stockfish/                 # stockfish-nnue-16-single.{js,wasm}
├── scripts/
│   ├── extract_attack_puzzles.py  # Two-pass Stockfish puzzle extractor
│   └── refine_morra.py            # Original single-pass Morra extractor
├── data_raw/                      # Source PGNs and intermediate files
└── src/
    ├── components/                # ChessBoardPanel, OpeningSrsPanel, AttackPatternPanel, StockfishExplorePanel
    └── lib/                       # pgnGraph.ts, fsrs.ts, stockfishWorker.ts
```

## Getting Started

```bash
npm install
npm run dev
```

To build for production:

```bash
npx tsc --noEmit && npm run build
```

## Adding a New Opening

1. Prepare a cleaned repertoire PGN (`repertoire.pgn`).
2. Generate attack puzzles using `scripts/extract_attack_puzzles.py` (requires `python-chess` and a local Stockfish binary):
   ```bash
   python scripts/extract_attack_puzzles.py \
     --pgn data_raw/your_games.pgn \
     --out-prefix your_opening \
     --out-dir public/openings/your-opening \
     --side white \
     --min-elo 2150 \
     --motif-style generic
   ```
3. Place `repertoire.pgn` and `puzzles.json` in `public/openings/your-opening/` and add an entry to `public/openings/manifest.json`.
