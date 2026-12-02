# Rules for working on this project
1. The language model never calculates chess. It only rewords facts from `src/core`.
2. Every sentence a detector produces must be provably true. When unsure, return nothing.
3. Chess logic lives in `src/core` with no browser code, and has tests.
4. Run `npm test` and `npm run smoke` after changes. After prompt or model changes, rerun `npm run coach-test`.
5. Never analyse a game that is still in progress on another site.
6. Do not copy Chess.com's piece art, board colours, sounds or move symbols.
7. Security comes first. Every GitHub repository of this owner has every security feature turned on, and new repositories get them when created: secret scanning and push protection, private vulnerability reporting, dependency graph, Dependabot alerts, security updates and grouped updates, CodeQL, a ruleset that blocks force pushes and deletion of the default branch, Actions limited to read-only tokens, SHA-pinned actions and approval for outside contributors' workflows. Check these after any repository change, and ask before turning on anything that costs money (AI credits).
