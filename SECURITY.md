# Security

Chess Coach is a static site: no server, no accounts, no API keys. Everything runs in the visitor's browser, and their games stay in that browser's storage.

## What is in place
- Content Security Policy: the page can only contact itself, the Chess.com and Lichess APIs, and the Hugging Face model host; no inline or third-party scripts.
- The site refuses to run inside another site's frame.
- Game links are only kept when they point to chess.com or lichess.org over https. Backups and PGN files are size-limited and checked before use.
- The large Maia-3 models are pinned to one Hugging Face revision and verified against their SHA-256 before use.
- CI: gitleaks secret scan before every deploy, CodeQL analysis, `npm audit`, dependency install scripts disabled, GitHub Actions pinned to commit hashes with least-privilege tokens, and Dependabot updates.
- Optional voice input uses the browser's speech recognition, which may send audio to the browser maker's service; it only runs when you press "Say it".

## Reporting a problem
Please use GitHub's private vulnerability reporting on this repository (Security tab, "Report a vulnerability") rather than a public issue.
