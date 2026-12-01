# Rules for working on this project
1. The language model never calculates chess. It only rewords facts from `src/core`.
2. Every sentence a detector produces must be provably true. When unsure, return nothing.
3. Chess logic lives in `src/core` with no browser code, and has tests.
4. Run `npm test` and `npm run smoke` after changes. After prompt or model changes, rerun `npm run coach-test`.
5. Never analyse a game that is still in progress on another site.
6. Do not copy Chess.com's piece art, board colours, sounds or move symbols.
