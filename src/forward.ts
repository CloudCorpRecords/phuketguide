/**
 * phuketguide core: a forwarding client for the hosted
 * Kvartiry-Phuket MCP server, which publishes Phuket data
 * for read-only querying.
 *
 * Nothing is cached locally. tools/list is answered from
 * the literal definitions below, which reproduce a live
 * capture of the upstream server word for word (name,
 * title, description and inputSchema exactly as captured).
 * A tools/call travels upstream over a streamable-HTTP
 * JSON-RPC session: an initialize POST, a
 * notifications/initialized POST, then the tools/call
 * POST, carrying the Mcp-Session-Id response header on
 * later requests when the upstream issues one. The
 * session opens lazily on the first forwarded call and is
 * reused for the client's lifetime.
 *
 * The full captured surface is registered: all 14 tools.
 * The surface is read-only querying of the site's
 * published Phuket data: Russian-language guides on
 * buying, renting, taxes, visas and island life, district
 * overviews, a dated asking-price aggregate slice,
 * official statutory condo assessment rates, current
 * weather and climate normals, the aggregated FAQ, beach
 * comparison, webcam status, today's sea state, calm-beach
 * ratings, and observed airport weather.
 *
 * The endpoint is pinned to https://kvartiry-phuket.com/mcp
 * and may be replaced with the KVARTIRY_PHUKET_MCP_URL
 * environment variable (that override is a labelled
 * reconstruction). The registry record declares NO
 * headers on the remote: no auth header is ever sent,
 * under any environment.
 *
 * A successful upstream result is returned exactly as
 * received, isError flag and extra fields included.
 * Failures — an upstream JSON-RPC error, a non-2xx
 * status, a body that cannot be parsed, or a fetch that
 * throws or times out — become an isError result whose
 * text begins with `phuketguide error:` (that rendering
 * is a labelled reconstruction). Replies may be plain
 * JSON or SSE (`data:` lines); the JSON-RPC message
 * whose id matches the request wins.
 */
import type {
  FetchFn,
  FetchResponseLike,
  ForwardDeps,
  ToolArgs,
  ToolDef,
  ToolResult,
} from "./types.js";

export const VERSION = "0.1.0";

export const DEFAULT_ENDPOINT_URL = "https://kvartiry-phuket.com/mcp";

export const DEFAULT_TIMEOUT_MS = 30000;

export const PROTOCOL_VERSION = "2025-03-26";

/* ------------------------------------------------------------------ */
/* Tool definitions (tools/list literals, verbatim from the live       */
/* capture in harness/fixtures/kvartiry-phuket-tools-original.json;    */
/* generated programmatically by parsing and re-serialising the        */
/* fixture JSON, never retyped)                                        */
/* ------------------------------------------------------------------ */

// TOOL_DEFS_GENERATED_START
export const TOOL_DEFS: ToolDef[] = [
  {
    "name": "search_guides",
    "title": "Поиск гайдов",
    "description": "Ищет по опубликованным гайдам Kvartiry-Phuket о покупке, аренде, налогах, визах и жизни на Пхукете (тексты на русском). Возвращает до 10 гайдов: заголовок, URL, описание и дату обновления. Search the published Russian-language Phuket guides; cite the returned URLs.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "description": "Поисковый запрос на русском или английском, например «налог на аренду» или «freehold»."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 10,
          "default": 5,
          "description": "Сколько гайдов вернуть (1–10)."
        }
      },
      "required": [
        "query"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "get_guide",
    "title": "Гайд: разделы и текст",
    "description": "Возвращает гайд по slug: заголовок, URL, описание, дату обновления, вступление и список разделов (H2) со ссылками. С параметром section — Markdown-текст одного раздела. Returns a guide's outline, or one section's Markdown; cite the returned URL.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "slug": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9-]{0,119}$",
          "maxLength": 120,
          "description": "Slug гайда из search_guides, например «freehold-vs-leasehold-thailand»."
        },
        "section": {
          "type": "integer",
          "minimum": 1,
          "maximum": 60,
          "description": "Номер раздела из списка разделов (1 — первый H2). Без параметра возвращается структура гайда."
        }
      },
      "required": [
        "slug"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "list_districts",
    "title": "Районы Пхукета",
    "description": "Список районов Пхукета, у которых есть обзорная страница Kvartiry-Phuket: slug, название, URL и наличие строки в датированном срезе цен предложения. Lists the Phuket districts covered by the site.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "get_district",
    "title": "Обзор района",
    "description": "Обзор района по slug: расположение, инфраструктура, плюсы и минусы, кому подходит, связанные гайды и (если опубликована) строка цен предложения из среза /ceny/. District overview by slug; cite the returned URL.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "slug": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9-]{0,119}$",
          "maxLength": 60,
          "description": "Slug района из list_districts, например «rawai»."
        }
      },
      "required": [
        "slug"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "get_asking_prices",
    "title": "Цены предложения",
    "description": "Датированный агрегированный срез цен предложения (asking prices) на квартиры и кондо Пхукета из /ceny/: медианы и диапазоны с размером выборки — по спальням, бюджетам и районам. Это цены объявлений, не цены сделок; лицензия CC BY 4.0. Dated asking-price aggregates, not transaction prices.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "district": {
          "type": "string",
          "minLength": 1,
          "maxLength": 60,
          "description": "Необязательно: slug или название района, например «choeng-thale», «Rawai» или «Раваи»."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "get_condo_assessment",
    "title": "Оценочные ставки кондоминиумов",
    "description": "Официальные статутные оценочные ставки (THB/м²) Департамента казначейства Таиланда по кондоминиумам Пхукета: минимум, медиана и максимум по жилым категориям и число записей. Это не рыночная цена. Поиск по тайскому названию или condominium_id и по амфе (mueang-phuket, kathu, thalang). Official statutory assessment rates, not market prices.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100,
          "description": "Необязательно: часть тайского названия кондоминиума или его числовой condominium_id."
        },
        "district": {
          "type": "string",
          "minLength": 1,
          "maxLength": 40,
          "description": "Необязательно: амфе — mueang-phuket, kathu или thalang (можно по-английски или по-тайски)."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "get_weather_now",
    "title": "Погода на Пхукете сейчас",
    "description": "Текущая погода на Пхукете по модели MET Norway: температура, «ощущается как» (индекс жары), ветер, влажность, облачность, осадки ближайшего часа, восход и закат, плюс прогноз на 24 часа по часам и до 10 дней по дням. Current weather plus 24-hour and 10-day outlook; cite the returned URL.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "lat": {
          "type": "number",
          "minimum": 7.5,
          "maximum": 8.4,
          "description": "Необязательно: широта точки на Пхукете (по умолчанию 7,9 — западное побережье)."
        },
        "lon": {
          "type": "number",
          "minimum": 98.1,
          "maximum": 98.6,
          "description": "Необязательно: долгота точки на Пхукете (по умолчанию 98,3)."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "get_climate",
    "title": "Климат Пхукета по месяцам",
    "description": "Месячные нормы Пхукета за 2015–2025 (реанализ ERA5, температура моря Météo-France, станция аэропорта): осадки (медиана и среднее), дни с дождём, температура воздуха и моря, волны, облачность. Без параметра — обзор всех 12 месяцев, с month (1–12) — один месяц подробно. Monthly climate normals 2015–2025; cite the returned URL.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "month": {
          "type": "integer",
          "minimum": 1,
          "maximum": 12,
          "description": "Необязательно: номер месяца (1 — январь, 10 — октябрь)."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "search_faq",
    "title": "Поиск по вопросам и ответам",
    "description": "Ищет по FAQ сайта: сотни вопросов с ответами со страниц гайдов, районов, погоды по месяцам и пляжей — с URL страницы-источника и датой обновления. Search the site's aggregated FAQ; cite the returned URLs.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "description": "Поисковый запрос, например «погода на пхукете в октябре» или «налог при продаже»."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 10,
          "default": 5,
          "description": "Сколько пар вопрос-ответ вернуть (1–10)."
        }
      },
      "required": [
        "query"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "search_beaches",
    "title": "Поиск пляжей Пхукета",
    "description": "Ищет по сравнению пляжей Пхукета: сторона острова, длина берега, дорога из аэропорта, инфраструктура в пешей доступности и живая камера рядом. Beach comparison by name; cite the returned URLs.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100,
          "description": "Название пляжа на русском или английском, например «Ката» или «Nai Harn»."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 10,
          "default": 5,
          "description": "Сколько пляжей вернуть (1–10)."
        }
      },
      "required": [
        "query"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "list_webcams",
    "title": "Веб-камеры Пхукета",
    "description": "Вызывайте, если спрашивают, какие камеры в эфире сейчас или где посмотреть пляж Пхукета онлайн. Список веб-камер Пхукета с честным статусом (live или offline и когда проверяли), координатами и ссылками на страницы камер с текущей погодой. Lists the Phuket webcams with their honest status; cite the returned URLs.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "get_sea_today",
    "title": "Море на Пхукете сегодня",
    "description": "Вызывайте, если спрашивают, где на Пхукете сегодня нет волн, на каком пляже сейчас спокойное море, какая сторона острова тише или какая сейчас вода. Возвращает класс волнения у берега (спокойно, умеренно, волны) и оценку высоты волны для 25 пляжей по прогнозу NOAA WAVEWATCH III (обновление каждые 6 часов), вердикт сервера «где тише», температуру воды NOAA OISST, время данных и ссылку на страницу; с параметром beach — один пляж. Данные старше 12 часов не выдаются: ответ «нет свежих данных». Модель открытого моря и формы бухты; решают флаги спасателей. Call it for «where is the sea calm in Phuket today»; cite the returned URL.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "beach": {
          "type": "string",
          "minLength": 2,
          "maxLength": 60,
          "description": "Необязательно: пляж по-русски или по-английски, например «Ката», «Nai Harn» или «panwa». Без параметра — все 25 пляжей."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "get_calm_beaches",
    "title": "Пляжи без волн по месяцам",
    "description": "Вызывайте, если спрашивают, на каком пляже Пхукета спокойнее купаться в определённом месяце: например, где нет волн в августе или куда ехать в июле за тихим морем. Возвращает рейтинг 25 пляжей по доле спокойных дней месяца за 2017–2026 (модель NOAA WAVEWATCH III и форма бухты по OpenStreetMap) с числом дней; где оценка зависит от точки в море — диапазон, место по нижней границе. Это многолетняя статистика, не прогноз: про сегодня — get_sea_today. Модель открытого моря и формы бухты; решают флаги спасателей. Calm beaches by month; cite the returned URL.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "month": {
          "type": "integer",
          "minimum": 1,
          "maximum": 12,
          "description": "Номер месяца: 1 — январь, 8 — август."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 25,
          "default": 10,
          "description": "Сколько первых мест рейтинга вернуть (1–25); пляжи с той же долей, что у последнего, тоже войдут."
        }
      },
      "required": [
        "month"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "get_observed_weather",
    "title": "Как было на самом деле: погода по месяцам",
    "description": "Вызывайте, если спрашивают, как было на самом деле: сколько дождливых дней, гроз и долгих дневных дождей было на Пхукете в последнем таком месяце (например, в сентябре этого года) и больше это или меньше обычного. Возвращает наблюдения метеостанции аэропорта (METAR VTSP, архив Iowa Environmental Mesonet) за последний полный месяц и среднее за прошлые годы, время данных и ссылку на источник: страницу месяца, если эти наблюдения уже есть на ней, иначе JSON. Это факт прошлого, а не прогноз; климатическая норма — get_climate. Observed airport weather by month; cite the returned URL.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "month": {
          "type": "integer",
          "minimum": 1,
          "maximum": 12,
          "description": "Номер месяца: 1 — январь, 9 — сентябрь. Вернётся последний полный такой месяц по наблюдениям."
        }
      },
      "required": [
        "month"
      ],
      "additionalProperties": false
    }
  }
];
// TOOL_DEFS_GENERATED_END

export const TOOL_NAMES = TOOL_DEFS.map((t) => t.name);

/** Whether `name` belongs to the captured surface. */
export function isKnownTool(name: string): boolean {
  return TOOL_NAMES.includes(name);
}

/* ------------------------------------------------------------------ */
/* Forwarding client                                                   */
/* ------------------------------------------------------------------ */

function errorResult(detail: string): ToolResult {
  return {
    content: [{ type: "text", text: `phuketguide error: ${detail}` }],
    isError: true,
  };
}

function rpcErrorMessage(error: unknown): string {
  if (error !== null && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message !== "") return message;
    return JSON.stringify(error);
  }
  return String(error);
}

/**
 * Read a JSON-RPC response body, tolerating SSE framing.
 * Returns the message whose id matches `expectedId` when
 * present, otherwise the last parseable message, otherwise
 * null when nothing in the body parses.
 */
export function parseRpcBody(
  text: string,
  expectedId?: number,
): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const candidates: Record<string, unknown>[] = [];
  const tryPush = (payload: string): void => {
    try {
      const parsed: unknown = JSON.parse(payload);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        candidates.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Not a JSON payload; skip this candidate.
    }
  };
  if (trimmed.includes("data:")) {
    for (const line of trimmed.split("\n")) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue;
      const payload = t.slice("data:".length).trim();
      if (payload !== "" && payload !== "[DONE]") tryPush(payload);
    }
  } else {
    tryPush(trimmed);
  }
  if (candidates.length === 0) return null;
  if (expectedId !== undefined) {
    const match = candidates.find((c) => c.id === expectedId);
    if (match !== undefined) return match;
  }
  return candidates[candidates.length - 1];
}

async function defaultFetch(
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
): Promise<FetchResponseLike> {
  return fetch(url, init) as unknown as FetchResponseLike;
}

/**
 * A forwarding client holding a single upstream session,
 * opened lazily on first use and reused from then on
 * (for the process lifetime in the MCP server, or for a
 * single invocation in the CLI).
 */
export class PhuketguideClient {
  private readonly deps: ForwardDeps;
  private sessionId: string | null = null;
  private ready = false;
  private sessionPromise: Promise<void> | null = null;
  private idCounter = 0;

  constructor(deps: ForwardDeps = {}) {
    this.deps = deps;
  }

  private fetchFn(): FetchFn {
    return this.deps.fetchFn ?? defaultFetch;
  }

  private endpointUrl(): string {
    if (this.deps.url && this.deps.url.trim() !== "") return this.deps.url.trim();
    const raw = (this.deps.env ?? process.env).KVARTIRY_PHUKET_MCP_URL;
    if (raw && raw.trim() !== "") return raw.trim();
    return DEFAULT_ENDPOINT_URL;
  }

  private timeoutMs(): number {
    if (typeof this.deps.timeoutMs === "number" && this.deps.timeoutMs > 0) {
      return this.deps.timeoutMs;
    }
    return DEFAULT_TIMEOUT_MS;
  }

  private nextId(): number {
    this.idCounter += 1;
    return this.idCounter;
  }

  private async post(
    body: unknown,
    withSession: boolean,
  ): Promise<FetchResponseLike> {
    // The registry record declares NO headers on the remote:
    // no Authorization (or any other auth) header is ever sent.
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (withSession && this.sessionId !== null) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs());
    try {
      return await this.fetchFn()(this.endpointUrl(), {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async ensureSession(): Promise<void> {
    if (this.ready) return;
    if (this.sessionPromise === null) {
      this.sessionPromise = (async () => {
        const initId = this.nextId();
        const initRes = await this.post(
          {
            jsonrpc: "2.0",
            id: initId,
            method: "initialize",
            params: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: {},
              clientInfo: { name: "phuketguide", version: VERSION },
            },
          },
          false,
        );
        const sessionId = initRes.headers.get("mcp-session-id");
        if (sessionId) this.sessionId = sessionId;
        const initText = await initRes.text();
        const initParsed = parseRpcBody(initText, initId);
        if (initParsed !== null && initParsed.error) {
          throw new Error(rpcErrorMessage(initParsed.error));
        }
        if (initRes.status < 200 || initRes.status >= 300) {
          throw new Error(`HTTP ${initRes.status}`);
        }
        if (initParsed === null && initText.trim() !== "") {
          throw new Error("malformed response");
        }
        const initializedRes = await this.post(
          { jsonrpc: "2.0", method: "notifications/initialized" },
          true,
        );
        try {
          await initializedRes.text();
        } catch {
          // Nothing needed from the notification response body.
        }
        this.ready = true;
      })();
    }
    try {
      await this.sessionPromise;
    } catch (err) {
      this.sessionPromise = null;
      this.sessionId = null;
      throw err;
    }
  }

  /** Forward one tool call; upstream failures come back as isError results. */
  async callTool(name: string, args: ToolArgs): Promise<ToolResult> {
    try {
      await this.ensureSession();
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }

    const callId = this.nextId();
    let callRes: FetchResponseLike;
    try {
      callRes = await this.post(
        {
          jsonrpc: "2.0",
          id: callId,
          method: "tools/call",
          params: { name, arguments: args ?? {} },
        },
        true,
      );
    } catch (err) {
      return errorResult(
        `request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const parsed = parseRpcBody(await callRes.text(), callId);
    if (parsed !== null && parsed.error) {
      return errorResult(rpcErrorMessage(parsed.error));
    }
    if (callRes.status < 200 || callRes.status >= 300) {
      return errorResult(`HTTP ${callRes.status}`);
    }
    if (parsed === null) return errorResult("malformed response");
    const result = parsed.result as ToolResult | undefined;
    if (result === undefined || result === null || typeof result !== "object") {
      return errorResult("malformed response");
    }
    // Hand the upstream result back exactly as received.
    return result;
  }
}

/** Build a forwarding client; tests inject a fake fetch and env through deps. */
export function createClient(deps: ForwardDeps = {}): PhuketguideClient {
  return new PhuketguideClient(deps);
}

/** One-shot helper: a fresh client for a single call (the CLI path). */
export async function callTool(
  name: string,
  args: ToolArgs,
  deps: ForwardDeps = {},
): Promise<ToolResult> {
  return new PhuketguideClient(deps).callTool(name, args);
}
