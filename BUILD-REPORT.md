# BUILD REPORT — phuketguide

Clean-room rebuild of `com.kvartiry-phuket/phuket` v1.1.0
(remote-only MCP server at `https://kvartiry-phuket.com/mcp`),
built 2026-10-28 as a forwarding client. Package: `@reneturcios/phuketguide`
0.1.0, registry name `io.github.CloudCorpRecords/phuketguide`.

## Surface built

**FULL surface: all 14 captured tools built**, none omitted.

| Tool | Required fields as served |
|------|---------------------------|
| `search_guides` | `query` |
| `get_guide` | `slug` |
| `list_districts` | *(none — no `required` key in the capture, served verbatim)* |
| `get_district` | `slug` |
| `get_asking_prices` | *(none — no `required` key in the capture, served verbatim)* |
| `get_condo_assessment` | *(none — no `required` key in the capture, served verbatim)* |
| `get_weather_now` | *(none — no `required` key in the capture, served verbatim)* |
| `get_climate` | *(none — no `required` key in the capture, served verbatim)* |
| `search_faq` | `query` |
| `search_beaches` | `query` |
| `list_webcams` | *(none — no `required` key in the capture, served verbatim)* |
| `get_sea_today` | *(none — no `required` key in the capture, served verbatim)* |
| `get_calm_beaches` | `month` |
| `get_observed_weather` | `month` |

Each served tool carries exactly the keys `name`, `title`,
`description`, `inputSchema`, all with `additionalProperties: false`
exactly as captured. Property shapes are served verbatim, including
`search_guides`' optional `limit` (integer, 1..10, default 5),
`get_guide`'s `slug` pattern (`^[a-z0-9][a-z0-9-]{0,119}$`) and
optional `section` (integer, 1..60), `get_weather_now`'s `lat`
(7.5..8.4) / `lon` (98.1..98.6), and `get_calm_beaches`' optional
`limit` (integer, 1..25, default 10). The tool literals were
generated programmatically from
`harness/fixtures/kvartiry-phuket-tools-original.json` by the script
at `/tmp/laneb8-phuketguide-scratch/gen.py` (parse + re-serialise,
spliced into `src/forward.ts` between the TOOL_DEFS_GENERATED
markers) — never retyped — and the generator's round-trip check
confirmed the spliced block parses back deep-equal to the
fixture's 14 tool objects, in order. Tools are registered via
the MCP SDK low-level Server API (`ListToolsRequestSchema` /
`CallToolRequestSchema` handlers), not McpServer+zod.

The surface is read-only querying of the site's published Phuket
data: Russian-language guides on buying, renting, taxes, visas
and island life, district overviews, a dated CC BY 4.0
asking-price aggregate slice (listing prices, not transaction
prices), official Thai Treasury statutory condo assessment rates
(not market prices), current weather and 2015–2025 climate
normals, the site's aggregated FAQ, beach comparison, webcam
status, today's sea state and calm-beach ratings from NOAA
models, and observed airport weather. A published dataset read:
no sends, no bookings, no payments, no caller-named
person/entity screening.

## Fixture conflicts

**None.** The spec and the fixture agree on the tools' names,
titles, descriptions, the `required` arrays (`query`; `slug`;
`slug`; `query`; `query`; `month`; `month`; and none for
`list_districts` / `get_asking_prices` / `get_condo_assessment` /
`get_weather_now` / `get_climate` / `list_webcams` /
`get_sea_today`), and the property shapes.

## Labelled reconstructions (from the spec's Wire section)

- Upstream endpoint pinned: `https://kvartiry-phuket.com/mcp`.
- Env override `KVARTIRY_PHUKET_MCP_URL` — labelled reconstruction.
- The registry record declares NO headers on the remote: no auth
  header is ever sent, under any environment. Tests assert that no
  `Authorization` header (and no `X-API-Key` header) is sent with an
  empty environment, with a `KVARTIRY_PHUKET_API_KEY`-style variable
  present, and with `AUTHORIZATION` / `API_KEY` /
  `KVARTIRY_PHUKET_TOKEN` variables present.
- Error rendering `phuketguide error:` text for upstream failures
  — labelled reconstruction.
- Upstream results pass through verbatim, including `isError` and
  extra fields. tools/call is forwarded as streamable-HTTP JSON-RPC:
  initialize (protocolVersion `2025-03-26`) →
  notifications/initialized → tools/call, honouring `Mcp-Session-Id`
  when issued; plain-JSON and SSE replies are both parsed. The
  forwarding core takes an injectable fetch; tests stub the
  upstream — no live network calls in tests, and no live call is
  claimed beyond the coordinator's tools/list capture.

## Deviations

**None.** No write-guard workaround was needed in this session:
the lockfile, `npm install`, `tsc` build and test suite all ran
through the normal routes (direct `node_modules/.bin/tsc` and
`node_modules/.bin/tsx` binaries were used for type-check, build
and test invocation), and `dist/` is the direct output of
`tsc` on the validated sources.

## Lockfile

Generated clean from birth (Route 3, clean dir, no
`node_modules`, no pre-existing lockfile):
`npm install --package-lock-only --ignore-scripts --offline`
→ success. Parses as JSON; `name` == `@reneturcios/phuketguide`;
exactly **128** package entries; sha256
`9195fdb4fb9f1ba8ad32b740454fc5a34196d0ea9937ff2ee31b4024468cb295`.
`npm install --ignore-scripts --offline` then succeeded and the
lockfile sha256 was re-verified **unchanged** afterwards.

## server.json

- Description exactly: "Phuket guides, districts, asking prices, condo assessments, weather, beaches and webcams." — **89 characters**.
- npm package entry carries `"version": "0.1.0"`; the OCI entry
  (`ghcr.io/cloudcorprecords/phuketguide:0.1.0`) carries **no**
  `version` field. Both entries carry packageArguments
  `[{type: positional, value: mcp}]` and transport stdio. Dockerfile
  (node:20-alpine, both stages) carries the label
  `io.modelcontextprotocol.server.name="io.github.CloudCorpRecords/phuketguide"`.
  Container workflow `IMAGE` is `ghcr.io/cloudcorprecords/phuketguide`
  and its smoke test asserts the server name `phuketguide`.

## Verification (run 2026-10-28, builder session)

1. `npm install --package-lock-only --ignore-scripts --offline`
   → success; lockfile parses, name `@reneturcios/phuketguide`,
   128 package entries (see Lockfile).
2. `npm install --ignore-scripts --offline` → success; lockfile
   sha256 unchanged.
3. `tsc --noEmit` (direct `node_modules/.bin/tsc`) → exit 0.
4. `tsc` build → exit 0; `node dist/cli.js --version` → `0.1.0`.
5. Full suite (`tsx --test test/*.test.ts`, direct
   `node_modules/.bin/tsx`) → **77 tests, 77 pass, 0 fail**
   (registration-integrity suite deep-equals the served tools/list
   against the fixture's 14 tools, in order, at both the registry
   level and through an in-memory-transport MCP `tools/list`; plus
   per-tool schema detail assertions, session handling/reuse, env
   override, the no-Authorization-header assertions under every
   environment, verbatim argument forwarding for all 14 tools and
   result pass-through including upstream isError, SSE parsing,
   error rendering, MCP-layer validation, and CLI behaviour).
6. Parity (harness, tools-file mode):
   `python3 /home/hatch/workspace/mcp-rebuild-100/harness/parity.py --original /home/hatch/workspace/mcp-rebuild-100/harness/fixtures/kvartiry-phuket-tools-original.json --rebuild "stdio:node /home/hatch/workspace/mcp-rebuild-100/builds/phuketguide/dist/cli.js mcp" --out /home/hatch/workspace/mcp-rebuild-100/builds/phuketguide/parity-out/`
   → **verdict PASS, parity 100.0** (14/14 identical, 0 missing,
   0 extra, no schema diffs). Output in `parity-out/`.
