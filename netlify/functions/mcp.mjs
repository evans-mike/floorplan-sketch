// Netlify Function (v2) serving Footprint's stateless Streamable HTTP MCP endpoint at /mcp.
import { handleMcpMessage, getDiscoveryInfo, DEFAULT_ORIGIN } from '../../src/mcp-core.js';

const MAX_BODY_BYTES = 128 * 1024; // 128 KB abuse guardrail

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function resolveOrigin(req) {
  try {
    const url = new URL(req.url);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
      return url.origin;
    }
    return url.origin || DEFAULT_ORIGIN;
  } catch {
    return DEFAULT_ORIGIN;
  }
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const origin = resolveOrigin(req);

  if (req.method === 'GET') {
    const accept = req.headers.get('accept') || '';
    // Streamable HTTP spec allows stateless servers without server-initiated SSE to return 405
    if (accept.includes('text/event-stream') && !accept.includes('text/html') && !accept.includes('application/json')) {
      return new Response('Stateless MCP server does not support GET SSE streams; use POST /mcp.', {
        status: 405,
        headers: { Allow: 'POST, OPTIONS', ...CORS_HEADERS },
      });
    }
    return jsonResponse(getDiscoveryInfo(origin), 200);
  }

  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST, GET, OPTIONS', ...CORS_HEADERS },
    });
  }

  const contentLength = Number(req.headers.get('content-length') || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return jsonResponse(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request body exceeds 128 KB limit' } },
      413
    );
  }

  let rawBody;
  try {
    rawBody = await req.text();
  } catch {
    return jsonResponse(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Failed to read request body' } },
      400
    );
  }

  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return jsonResponse(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request body exceeds 128 KB limit' } },
      413
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return jsonResponse(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } },
      400
    );
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0 || parsed.length > 20) {
      return jsonResponse(
        { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch must contain between 1 and 20 messages' } },
        400
      );
    }
    const responses = [];
    for (const item of parsed) {
      const res = await handleMcpMessage(item, { origin });
      if (res !== null) responses.push(res);
    }
    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonResponse(responses, 200);
  }

  const result = await handleMcpMessage(parsed, { origin });
  if (result === null) {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  return jsonResponse(result, 200);
}

export const config = {
  path: '/mcp',
};
