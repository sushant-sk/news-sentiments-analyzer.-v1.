# BEST ANALYZER

An Indian stock news-intelligence dashboard with:

- Individual Stock Analyzer (company name or NSE/BSE ticker)
- Portfolio Analyzer (Excel `.xlsx`/`.xls` and CSV upload, any column layout)
- Separate **Muse** and **Google Gemini** provider buttons in each section
- Latest sourced news retrieval first, then AI sentiment analysis with citations
- 0-100 sentiment score, catalysts, risks, opportunities and upcoming events
- Watchlist, analysis history, Muse-vs-Gemini comparison and CSV export

## Notes on this source snapshot

This code was built as a Muse space (React client in `client/`, server
actions in `server/src/actions.ts`, Drizzle migrations in `drizzle/`).
It depends on the Muse space runtime (`@hatch/space-sdk`, referenced as
`./vendor/space-sdk.tgz` in `package.json`), so it will not run standalone
outside that runtime without replacing those runtime pieces.

No API keys or credentials are included. The Gemini provider is called
through a securely connected credential; set `GEMINI_HELPER_PATH` to your
own Gemini helper/connector entry point if you adapt this code. Never commit
a real API key — use environment variables or a secrets manager.

No user data, portfolio files, reports, databases or build artifacts are
included in this snapshot.
