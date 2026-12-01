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

## Build my coach
On the Games tab: finds your level, builds White and Black openings, then analyses your games newest first using up to four engines. Play and Openings work while analysis runs. You can pause and resume. The level is a heuristic: a move-matching estimate kept between 100 below and 400 above your typical rating.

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
- Only simple tactics, mate and a few opening principles are named. Pawn structure, king safety, plans and endgame technique are not; such mistakes show as "cause not identified".
- No Lichess puzzle set and no level-by-level lessons.
- One level setting; no separate level per time control, clock-habit or opening-style tracking.
- Drills check your move but do not play out the opponent's replies.
- The opponent can lean toward weak themes, but cannot guarantee them. The effect has not been measured.
- No accounts or sync. Progress stays in one browser; use backup and restore to move it.

## Tuning
Verdict cut-offs are in `src/core/verdict.ts` (`POLICY`). They are starting guesses.
The fact check rejects replies with unlisted moves, squares or tactic words. It cannot catch every wrong sentence.

## Licences
This project: AGPL-3.0-or-later (see LICENSE). Third-party components and their licences are listed in NOTICES.md. Maia-3 is AGPL-3.0 and Stockfish.js and chessground are GPL-3.0; both are compatible with this project's AGPL-3.0 licence as long as the full source stays public, which this repository provides. This is not legal advice.
