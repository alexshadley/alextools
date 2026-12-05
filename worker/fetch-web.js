// Web tools for Fetch. web_search queries Cloudflare's Web Search API through the AI binding,
// which routes every search through the account's `default` AI Gateway and bills it to the
// gateway's credits (or a provider key stored on the gateway). web_fetch renders a page in
// Cloudflare Browser Run (formerly Browser Rendering) and returns it as Markdown, so pages that
// build their content with JavaScript read the same as static ones.

const GATEWAY_ID = 'default';
// Linkup (about $5 per 1,000 searches) gave clearly more relevant results than Cloudflare's
// default, Ceramic, in side-by-side tests. Exa and Ceramic are the other options.
const SEARCH_PROVIDER = 'linkup';
const DEFAULT_RESULTS = 5;
const MAX_RESULTS = 10;
const MAX_QUERY_LENGTH = 1024;
const MAX_DESCRIPTION = 600;
// The model reads long pages in windows of this many characters, using `start` to continue.
const PAGE_WINDOW = 20000;

export const WEB_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the public web. Returns result titles, URLs, and short descriptions; use web_fetch to read a result in full.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The search query, written as you would type it into a search engine.' },
          count: {
            type: 'integer',
            minimum: 1,
            maximum: MAX_RESULTS,
            description: `How many results to return. Defaults to ${DEFAULT_RESULTS}.`,
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: 'Open a public web page in a browser and return its text as Markdown. Long pages are returned in parts; pass the returned next_start to read the next part.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The full http or https URL to open.' },
          start: {
            type: 'integer',
            minimum: 0,
            description: 'Character offset to start reading from, for continuing a long page. Defaults to 0.',
          },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
];

export const WEB_TOOL_STATUSES = {
  web_search: 'Searching the web…',
  web_fetch: 'Reading a web page…',
};

export class WebToolError extends Error {}

function parseArgs(argumentsJson) {
  let args;
  try {
    args = JSON.parse(argumentsJson || '{}');
  } catch {
    throw new WebToolError('Tool arguments were not valid JSON.');
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new WebToolError('Tool arguments must be a JSON object.');
  }
  return args;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text) {
  return text.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? entity;
    const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(point) && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

function clip(value, length) {
  const text = typeof value === 'string' ? decodeEntities(value).replace(/\s+/g, ' ').trim() : '';
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

/** Reads a JSON error body from a Cloudflare API-style response, if it has one. */
async function errorDetail(response) {
  try {
    const body = await response.json();
    const message = body?.errors?.[0]?.message ?? body?.error?.message ?? body?.error;
    return typeof message === 'string' ? message : '';
  } catch {
    return '';
  }
}

async function search(env, args) {
  if (!env.AI) throw new WebToolError('Web search is not configured.');
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) throw new WebToolError('Provide a search query.');
  if (query.length > MAX_QUERY_LENGTH) throw new WebToolError(`Keep the query under ${MAX_QUERY_LENGTH} characters.`);
  const count = Number.isInteger(args.count) ? Math.min(Math.max(args.count, 1), MAX_RESULTS) : DEFAULT_RESULTS;

  const response = await env.AI.websearch({ gatewayId: GATEWAY_ID, provider: SEARCH_PROVIDER, query, limit: count });
  if (!response.ok) {
    const detail = await errorDetail(response);
    if (response.status === 429) throw new WebToolError('Web search is rate limited right now. Try again shortly.');
    if (response.status === 402) {
      throw new WebToolError('Web search is unavailable: the Cloudflare AI Gateway has no credits or search provider key.');
    }
    throw new WebToolError(`Web search failed (HTTP ${response.status})${detail ? `: ${detail.replace(/[.\s]+$/, '')}` : ''}.`);
  }
  const body = await response.json();
  const items = body?.items ?? body?.result?.items ?? [];
  return {
    query,
    results: (Array.isArray(items) ? items : []).slice(0, count).map((item) => ({
      title: clip(item?.title, 300),
      url: typeof item?.url === 'string' ? item.url : '',
      description: clip(item?.description, MAX_DESCRIPTION),
    })).filter((item) => item.url),
  };
}

function cleanUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    throw new WebToolError('Provide a full URL, including https://.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new WebToolError('Only http and https URLs can be opened.');
  if (url.username || url.password) throw new WebToolError('URLs with embedded credentials cannot be opened.');
  url.hash = '';
  return url.toString();
}

async function read(env, args) {
  if (!env.BROWSER) throw new WebToolError('Web browsing is not configured.');
  const url = cleanUrl(args.url);
  const start = Number.isInteger(args.start) && args.start > 0 ? args.start : 0;

  const response = await env.BROWSER.quickAction('markdown', {
    url,
    gotoOptions: { waitUntil: 'networkidle2', timeout: 30000 },
    // Markdown only needs the document and its scripts; skipping the rest saves browser time.
    rejectResourceTypes: ['image', 'media', 'font', 'stylesheet'],
  });
  let body;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok || body?.success !== true || typeof body.result !== 'string') {
    if (response.status === 429) throw new WebToolError('Web browsing is rate limited right now. Try again shortly.');
    const detail = body?.errors?.[0]?.message;
    throw new WebToolError(`The page could not be opened${typeof detail === 'string' && detail ? `: ${detail}` : ` (HTTP ${response.status})`}.`);
  }

  const meta = body.meta ?? {};
  const markdown = body.result;
  if (start >= markdown.length && markdown.length) {
    throw new WebToolError(`The page is only ${markdown.length} characters long.`);
  }
  const end = Math.min(start + PAGE_WINDOW, markdown.length);
  return {
    url: typeof meta.finalUrl === 'string' && meta.finalUrl ? meta.finalUrl : url,
    title: typeof meta.title === 'string' ? meta.title : '',
    ...(Number.isInteger(meta.status) ? { status: meta.status } : {}),
    length: markdown.length,
    ...(start ? { start } : {}),
    ...(end < markdown.length ? { next_start: end } : {}),
    content: markdown.slice(start, end),
  };
}

export async function executeWebTool(env, name, argumentsJson) {
  let result;
  try {
    const args = parseArgs(argumentsJson);
    if (name === 'web_search') result = await search(env, args);
    else if (name === 'web_fetch') result = await read(env, args);
    else result = { error: `Unknown tool: ${name}` };
  } catch (error) {
    if (!(error instanceof WebToolError)) console.error('Web tool failed', name, error);
    result = error instanceof WebToolError
      ? { error: error.message }
      : { error: `The ${name === 'web_search' ? 'web search' : 'page fetch'} failed unexpectedly. Please try again.` };
  }
  return JSON.stringify(result);
}
