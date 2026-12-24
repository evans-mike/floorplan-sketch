import test from 'node:test';
import assert from 'node:assert/strict';
import mcpHandler from '../netlify/functions/mcp.mjs';
import { decodePlanToken } from '../src/plan-codec.js';

const MCP_URL = 'https://footprint.putchapajamazon.com/mcp';

async function postRpc(payload) {
  const req = new Request(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const res = await mcpHandler(req);
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

test('CORS preflight and GET /mcp discovery / SSE handling', async () => {
  const optRes = await mcpHandler(new Request(MCP_URL, { method: 'OPTIONS' }));
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('access-control-allow-origin'), '*');

  const getJson = await mcpHandler(new Request(MCP_URL, { method: 'GET', headers: { Accept: 'application/json' } }));
  assert.equal(getJson.status, 200);
  const info = await getJson.json();
  assert.equal(info.name, 'footprint-mcp');
  assert.equal(info.auth, 'none');
  assert.equal(info.endpoint, MCP_URL);
  assert.ok(info.tools.some((t) => t.name === 'build_plan'));

  const getSse = await mcpHandler(new Request(MCP_URL, { method: 'GET', headers: { Accept: 'text/event-stream' } }));
  assert.equal(getSse.status, 405);
});

test('MCP Streamable HTTP handshake, resources, prompts, and tool discovery', async () => {
  const init = await postRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0.1' } },
  });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.equal(init.body.result.serverInfo.name, 'footprint-mcp');
  assert.match(init.body.result.instructions, /relativeTo/);

  const notif = await postRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notif.status, 202);
  assert.equal(notif.body, null);

  const tools = await postRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(tools.body.result.tools.length, 7);

  const resRead = await postRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'resources/read',
    params: { uri: 'footprint://rules' },
  });
  assert.match(resRead.body.result.contents[0].text, /Per-story non-overlap/);

  const prompt = await postRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'prompts/get',
    params: { name: 'sketch_floorplan', arguments: { brief: '2BR cabin', stories: 2 } },
  });
  assert.match(prompt.body.result.messages[0].content.text, /2BR cabin/);
});

test('build_plan with relative placement, 2nd-story stacking, and round-trip token decoding', async () => {
  const res = await postRpc({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'build_plan',
      arguments: {
        name: 'Agent Cabin',
        unitSystem: 'imperial',
        rooms: [
          { name: 'Living', width: 16, depth: 14, height: 9, tint: 'slate' },
          { name: 'Kitchen', width: 12, depth: 10, relativeTo: { room: 'Living', side: 'east', align: 'start' }, tint: 'ochre' },
          { name: 'Bedroom', width: 12, depth: 12, relativeTo: { room: 'Living', side: 'south', align: 'start' }, tint: 'sage' },
          { name: 'Loft', story: 2, width: 16, depth: 14, relativeTo: { room: 'Living', side: 'over' }, tint: 'indigo' },
        ],
      },
    },
  });

  assert.equal(res.status, 200);
  const out = res.body.result.structuredContent;
  assert.equal(out.validation.valid, true);
  assert.equal(out.metrics.roomCount, 4);
  // 1F: 224 + 120 + 144 = 488 sq ft; 2F: 224 sq ft; total = 712 sq ft
  assert.equal(out.metrics.totalArea, '712 sq ft');
  assert.equal(out.metrics.story1.area, '488 sq ft');
  assert.equal(out.metrics.story2.area, '224 sq ft');
  assert.equal(out.metrics.story2.baseZ, `9' 0"`);
  assert.ok(out.url.startsWith('https://footprint.putchapajamazon.com/#p='));

  const decoded = await decodePlanToken(out.url);
  assert.equal(decoded.name, 'Agent Cabin');
  assert.equal(decoded.rooms.length, 4);
  assert.equal(decoded.rooms[3].story, 2);
});

test('overlap conflict returns isError with blocking room and suggested non-overlapping coordinates', async () => {
  const res = await postRpc({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: {
      name: 'build_plan',
      arguments: {
        rooms: [
          { name: 'Room A', width: 10, depth: 10, x: 0, y: 0 },
          { name: 'Room B', width: 10, depth: 10, x: 4, y: 0 },
        ],
      },
    },
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.result.isError, true);
  assert.match(res.body.result.content[0].text, /overlaps "Room A"/);
  assert.equal(res.body.result.structuredContent.conflict.blockingRoom.name, 'Room A');
  assert.equal(res.body.result.structuredContent.conflict.suggestedPosition.x, `10' 0"`);
});

test('incremental add_room, update_room, remove_room, inspect_plan, and render_sheet workflow', async () => {
  const built = await postRpc({
    jsonrpc: '2.0',
    id: 20,
    method: 'tools/call',
    params: {
      name: 'build_plan',
      arguments: {
        name: 'Studio',
        rooms: [{ name: 'Main', width: "12' 0\"", depth: "10' 0\"" }],
      },
    },
  });
  const token1 = built.body.result.structuredContent.planToken;

  const added = await postRpc({
    jsonrpc: '2.0',
    id: 21,
    method: 'tools/call',
    params: {
      name: 'add_room',
      arguments: {
        planToken: token1,
        room: { name: 'Bath', width: 8, depth: 10, relativeTo: { room: 'Main', side: 'east' } },
      },
    },
  });
  const sAdded = added.body.result.structuredContent;
  assert.equal(sAdded.metrics.totalArea, '200 sq ft');
  // Shared 10' wall merged: outer rect is 20' x 10' -> perimeter 60' 0"
  assert.equal(sAdded.metrics.story1.exteriorPerimeter, `60' 0"`);

  const updated = await postRpc({
    jsonrpc: '2.0',
    id: 22,
    method: 'tools/call',
    params: {
      name: 'update_room',
      arguments: {
        planToken: sAdded.url, // accepts full URL too!
        room: 'Bath',
        updates: { name: 'Spa Bath', width: 10 },
      },
    },
  });
  const sUpd = updated.body.result.structuredContent;
  assert.equal(sUpd.metrics.totalArea, '220 sq ft');
  assert.equal(sUpd.updatedRoom.name, 'Spa Bath');

  const rendered = await postRpc({
    jsonrpc: '2.0',
    id: 23,
    method: 'tools/call',
    params: {
      name: 'render_sheet',
      arguments: { planToken: sUpd.planToken, frontDirection: 'north', sideDirection: 'west' },
    },
  });
  assert.match(rendered.body.result.structuredContent.svg, /<svg\s+xmlns=/);
  assert.match(rendered.body.result.structuredContent.svg, /Spa Bath/);

  const removed = await postRpc({
    jsonrpc: '2.0',
    id: 24,
    method: 'tools/call',
    params: {
      name: 'remove_room',
      arguments: { planToken: sUpd.planToken, room: 'Spa Bath' },
    },
  });
  assert.equal(removed.body.result.structuredContent.metrics.roomCount, 1);
  assert.equal(removed.body.result.structuredContent.metrics.totalArea, '120 sq ft');

  const inspected = await postRpc({
    jsonrpc: '2.0',
    id: 25,
    method: 'tools/call',
    params: { name: 'inspect_plan', arguments: { planToken: removed.body.result.structuredContent.url } },
  });
  assert.equal(inspected.body.result.structuredContent.metrics.totalArea, '120 sq ft');
});

test('guardrails reject oversized bodies and malformed JSON cleanly', async () => {
  const bigReq = new Request(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: 'x'.repeat(140 * 1024),
  });
  const bigRes = await mcpHandler(bigReq);
  assert.equal(bigRes.status, 413);

  const badJsonReq = new Request(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad json',
  });
  const badRes = await mcpHandler(badJsonReq);
  assert.equal(badRes.status, 400);
});
