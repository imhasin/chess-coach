# Chess Coach (version 0.1)

A local chess coach. Stockfish checks the moves, Maia-3 predicts what people at your level play, and Claude (optional) words the comments.

## Run it
You need [Node.js](https://nodejs.org) 22 or newer. In this folder:

    npm install
    npm run build
    npm start

Open http://localhost:4173. For development, use `npm run dev`.

## Add Claude (optional)
Copy `.env.example` to `.env`, add your Anthropic API key, and restart. API calls are billed to that key. Without a key, comments come from built-in templates.

## Free for everyone (GitHub Pages)
Pushing to `main` builds and publishes the site through `.github/workflows/pages.yml`. In the repository, open Settings, then Pages, and set Source to GitHub Actions.

Visitors need no account, key or install, and nobody pays per use:
- Games come straight from Chess.com or Lichess to the visitor's browser.
- Stockfish and Maia-3 run in the visitor's browser.
- Comments use built-in wording everywhere. In desktop Chrome 148 or newer, visitors can turn on free on-device AI wording in Settings (Chrome's built-in model; one-time download of a few GB; needs a capable computer). Claude wording is available only on the Claude-hosted page or with your own server and API key.
- Each person's games and progress stay in their own browser.

## Put it on a web host (nothing to install for users)
`npm run build` writes a static site to `dist/`. On an ordinary static host, one button imports from Chess.com or Lichess. Claude comments need either the Claude-hosted page or the local server, so a plain static host uses built-in comments.

The Claude-hosted version cannot connect to Chess.com or Lichess. There you download PGN files and choose them in the app.

## Build my coach
On the Games tab: finds your level, builds White and Black openings, then analyses your games newest first using up to four engines. Play and Openings work while analysis runs. You can pause and resume. The level is a heuristic: a move-matching estimate kept between 100 below and 400 above your typical rating.

## First: test the coach
Export your games as a PGN file, then run:

    npm run coach-test -- mygames.pgn "YourUsername" 1200 --claude

Rate the positions in `coach-test.md`. The target is agreeing with at least 45 of 50, with no invented moves or threats. Leave out `--claude` to rate the built-in comments.

## What is in this version
- Play with coach: Teach, Spar and Exam modes; human-like or full-strength (lite engine) opponent.
- Verdicts that combine winning chances lost with how often players at your level find a sound move.
- Import from Chess.com, Lichess or PGN; two-pass analysis; repeat-mistake tracking; level estimate.
- Opening repertoire from your games plus Maia predictions (no Lichess explorer token needed).
- Spaced-repetition drills from your mistakes and openings.
- Data stays in your browser. Export a backup in Settings. With Claude on, move facts and any idea you type are sent to the API.

## Not built yet
- Only simple tactics, mate and a few opening principles are named. Pawn structure, king safety, plans and endgame technique are not; such mistakes show as "cause not identified".
- No Lichess puzzle set and no level-by-level lessons.
- One level setting; no separate level per time control, clock-habit or opening-style tracking.
- Drills check your move but do not play out the opponent's replies.
- The opponent can lean toward weak themes, but cannot guarantee them. The effect has not been measured.
- No accounts or sync. Not ready to host for other people: it has no sign-in or per-user limits, so anyone who can reach the server could spend your API credit.

## Tuning
Verdict cut-offs are in `src/core/verdict.ts` (`POLICY`). They are starting guesses.
The fact check rejects replies with unlisted moves, squares or tactic words. It cannot catch every wrong sentence.

## Licences
This project: AGPL-3.0-or-later (see LICENSE). Third-party components and their licences are listed in NOTICES.md. Maia-3 is AGPL-3.0 and Stockfish.js and chessground are GPL-3.0; both are compatible with this project's AGPL-3.0 licence as long as the full source stays public, which this repository provides. This is not legal advice.
