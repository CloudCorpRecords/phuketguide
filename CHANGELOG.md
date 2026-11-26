# Changelog

## 0.1.0 (2026-10-28)

- First release: a forwarding client for the hosted Kvartiry-Phuket MCP server, which publishes Phuket data for read-only querying. All fourteen captured tools are answered locally for tools/list, and every tools/call is forwarded upstream over a streamable-HTTP JSON-RPC session (initialize, notifications/initialized, tools/call, honouring the Mcp-Session-Id header when the upstream issues one).
- Tools: `search_guides`, `get_guide`, `list_districts`, `get_district`, `get_asking_prices`, `get_condo_assessment`, `get_weather_now`, `get_climate`, `search_faq`, `search_beaches`, `list_webcams`, `get_sea_today`, `get_calm_beaches`, `get_observed_weather` — published guides, district overviews, dated asking-price aggregates, official condo assessment rates, current weather, climate normals, aggregated FAQ, beach comparison, webcam status, today's sea state, calm-beach ratings by month, and observed airport weather.
- Upstream results pass through verbatim, including the isError flag; upstream failures surface as `phuketguide error:` text results.
- One bin serves the CLI (one subcommand per tool, plus `--version`) and the stdio MCP server (`mcp` subcommand). The upstream endpoint can be overridden via `KVARTIRY_PHUKET_MCP_URL`. The registry record declares no headers on the remote, so no auth header is ever sent.
