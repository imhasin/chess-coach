# Chess Coach

A free chess coach that runs entirely in the browser. Stockfish checks the moves, Maia-3 predicts what people at your level play, and comments explain the mistakes. No server, accounts or API keys.

## Where it runs
- **Public site:** built from this repository on every push to `main` (GitHub Pages via `.github/workflows/pages.yml`, or Cloudflare Pages; see below). Imports games straight from Chess.com and Lichess.
- **Claude-hosted page:** the same app published as a Claude artifact. Comments can be worded by Claude using the viewer's own Claude account. That page cannot reach Chess.com or Lichess, so games are downloaded as PGN files and chosen in the app.

Visitors need no account, key or install, and nobody pays per use:
- Games come straight from Chess.com or Lichess to the visitor's browser.
- Stockfish and Maia-3 run in the visitor's browser. The first visit downloads about 47 MB.
- Comments use built-in wording everywhere. In desktop Chrome 148 or newer, visitors can turn on free on-device AI wording in Settings (Chrome's built-in model; one-time download of a few GB; needs a capable computer).
- Each person's games and progress stay in their own browser.

## Hosting
**GitHub Pages:** in the repository, open Settings, then Pages, and set Source to GitHub Actions. Soft limit of 100 GB of traffic a month.

**Cloudflare Pages** (unlimited bandwidth on the free plan): connect this repository, then use build command `npm run build`, output directory `dist`, and environment variables `NODE_VERSION=22` and `ONNXRUNTIME_NODE_INSTALL=skip`. Every push to `main` redeploys.

## Develop
Node.js 22 or newer:

    npm install
    npm run dev

`npm test` runs unit tests, `npm run smoke` checks the engines and comments, `npm run build` writes the static site to `dist/`.

## What it does
- **Import** from Chess.com or Lichess by username (or PGN files). Filter by game type, and by the rating you had at the time (for example only games played at 1500-1600). Lichess games stream in, so long histories can be filtered.
- **Analysis tab:** where you stand (site rating, Lichess percentile when available, the level your moves match overall and per phase), score, accuracy (Lichess formula, simple mean), blunders per game, conversion of winning positions, saves from bad ones, rating and accuracy over time, accuracy by phase, when mistakes happen, results by colour, game type and opponent strength, accuracy with a low clock, mistake causes, openings and highlights.
- **Drill my puzzles:** positions from your own mistakes, avoidable and repeated ones first, filterable by theme, played out for up to three moves against Stockfish, with tips per theme.
- **Drill my openings:** the openings you play, each drilled as the lines most often played against you at your level (Maia-3 predictions, since the Lichess opening database now needs a login) and then a few lines of best play from Stockfish.
- **New openings:** 3,865 named openings and variations (Lichess opening list) to search and learn as White or Black, and openings suggested for your level: how often opponents near your rating allow the line, how Stockfish rates it, how often people at your level go wrong soon after, and how much theory it has. Each is drilled with best moves and with human replies.
- **Endgames:** 22 drills from basic mates to Lucena, Philidor, Vancura, queen against pawn and bishop and knight mate, each with the method written out and read by the voice coach. The Lichess tablebase judges every move exactly and defends perfectly. Drills are ordered by the kinds of endgame you go wrong in.
- **Puzzle library:** puzzles from the Lichess puzzle database by theme and difficulty, with themes picked from your own mistake types.
- **Mistake causes:** checkmates, hanging pieces, forks, pins, material, ignored threats, longer combinations, king safety, pawn structure, passed pawns, endgame technique, bad trades into endgames and time trouble. Anything else shows as "cause not identified".
- **Human or computer moves:** in human mode any sound move counts and the taught move is the one stronger humans choose; in computer mode only Stockfish's top moves count.
- **Play** a human-like opponent at your level that leans toward your openings and weak spots, with comments on your moves.

## Engines
- Interactive features (Play, puzzles, opening lines) use full Stockfish 19 (99 MB, large NNUE network) and the largest Maia-3 model the device can run: 79M with WebGPU, else 23M, downloaded once from Hugging Face into browser storage. Phones and failures fall back to Stockfish lite and Maia-3 5M. Choose in Settings.
- Bulk analysis of many games uses Stockfish lite on several workers (one per core, up to six) plus Maia-3 5M, with a shared position cache and batched model calls. The opening map builds alongside it.

## Test the coach's comments
Export your games as a PGN file, then run:

    npm run coach-test -- mygames.pgn "YourUsername" 1200

Rate the positions in `coach-test.md`. The target is agreeing with at least 45 of 50, with no invented moves or threats.

## What is in this version
- Play with coach: Teach, Spar and Exam modes; human-like or full-strength (lite engine) opponent.
- Verdicts that combine winning chances lost with how often players at your level find a sound move.
- Import from Chess.com, Lichess or PGN; two-pass analysis; repeat-mistake tracking; level estimate.
- Opening repertoire from your games plus Maia predictions (no Lichess explorer token needed).
- Spaced-repetition drills from your mistakes and openings.
- Data stays in your browser. Export a backup in Settings. On the Claude-hosted page with Claude on, move facts and any idea you type are sent to Claude.

## Not built yet
- Plans and piece placement are not named; such mistakes show as "cause not identified".
- No level-by-level lessons.
- Library puzzle difficulty is relative to a 1500 puzzle rating, because the app does not sign in to Lichess.
- One level setting; no separate level per time control, clock-habit or opening-style tracking.
- The opponent can lean toward weak themes, but cannot guarantee them. The effect has not been measured.
- No accounts or sync. Progress stays in one browser; use backup and restore to move it.

## Tuning
Verdict cut-offs are in `src/core/verdict.ts` (`POLICY`). They are starting guesses.
The fact check rejects replies with unlisted moves, squares or tactic words. It cannot catch every wrong sentence.

## Licences
This project: AGPL-3.0-or-later (see LICENSE). Third-party components and their licences are listed in NOTICES.md. Maia-3 is AGPL-3.0 and Stockfish.js and chessground are GPL-3.0; both are compatible with this project's AGPL-3.0 licence as long as the full source stays public, which this repository provides. This is not legal advice.
