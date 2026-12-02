# Third-party components

Chess Coach is free software under the GNU Affero General Public License v3.0 or later (see LICENSE). Its complete source code is in this repository, and the site links to it from Settings.

| Component | Version | Licence | Source |
|---|---|---|---|
| Maia-3 5M model (University of Toronto CSSLab), ONNX export via maia3-js | 0.2.0 | AGPL-3.0 (the Maia-3 repository's licence; the model card defers to it) | https://github.com/CSSLab/maia3 · https://huggingface.co/UofTCSSLab/Maia3-5M |
| Maia-3 23M and 79M (downloaded at run time, not stored in this repository) | | AGPL-3.0 | https://huggingface.co/cemoss17/maia3-onnx |
| maia3-js (Cem Unuvar) | 0.2.0 | MIT | https://www.npmjs.com/package/maia3-js |
| Stockfish.js (Stockfish 19, full and lite single-threaded builds) | 19.0.1 | GPL-3.0 | https://github.com/nmrugg/stockfish.js · https://github.com/official-stockfish/Stockfish |
| chessground | 10.5.0 | GPL-3.0-or-later | https://github.com/lichess-org/chessground |
| chess.js | 1.4.0 | BSD-2-Clause | https://github.com/jhlywa/chess.js |
| ONNX Runtime Web | 1.31.1 | MIT | https://github.com/microsoft/onnxruntime |
| React, React DOM | 19.3.1 | MIT | https://github.com/facebook/react |
| ts-fsrs | 6.0.1 | MIT | https://github.com/open-spaced-repetition/ts-fsrs |
| Lichess chess-openings (opening names, in `data/openings/`) | commit 48a8c0e | CC0-1.0 | https://github.com/lichess-org/chess-openings |
| idb-keyval | 6.3.0 | Apache-2.0 | https://github.com/jakearchibald/idb-keyval |

The exact builds used are pinned in `package-lock.json`. GPL-3.0 and AGPL-3.0 code may be combined under AGPL-3.0 (section 13 of each licence).

Maia-3 citation: Monroe, Eilender, Chalmers, Tang and Anderson, "Chessformer: A Unified Architecture for Chess Modeling", 2026.

Game data is fetched by each visitor's own browser from the public Chess.com Published-Data API and the Lichess API. Library puzzles come from the Lichess puzzle API (Lichess puzzles are CC0), and endgame drills are judged by the Lichess Syzygy tablebase API, both called from the visitor's browser without an account. This project is not affiliated with Chess.com, Lichess or Anthropic.
