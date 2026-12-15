// SPDX-License-Identifier: GPL-3.0-only
// The API's tools offered to AI agents through WebMCP, where the browser has
// it. WebMCP is young and its shape has changed between browser versions, so
// this looks for the forms in turn and uses the first it finds:
//
//   toolManager     window.toolManager.registerTool(tool, { signal }), each
//                   tool removed again by aborting the signal;
//   registerTool    (navigator | document | window).modelContext.registerTool(tool),
//                   one call a tool;
//   provideContext  the same object's provideContext({ tools }), all at once.
//
// Each tool calls the API method of the same name, so a WebMCP call is
// checked, undone and redrawn like every other call.

const PNG_DATA_URL = 'data:image/png;base64,';

// A tool's result as MCP content, for WebMCP and the MCP server (mcp/server.mjs): a picture
// (renderPng, exportPng, captureView) as an image item the model sees, rather than a data URL
// in text it cannot look at; the rest as JSON text and structured content.
export function mcpContent(r) {
  if (r && typeof r.dataUrl === 'string' && r.dataUrl.startsWith(PNG_DATA_URL)) {
    const { dataUrl, ...rest } = r;
    return { content: [{ type: 'image', data: dataUrl.slice(PNG_DATA_URL.length), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify(rest) }], structuredContent: rest };
  }
  return { content: [{ type: 'text', text: JSON.stringify(r) }], structuredContent: r };
}
const webmcpError = (e) => ({ content: [{ type: 'text', text: e && e.message ? e.message : String(e) }], isError: true });

// Registers the API's tools. scope: { window, navigator, document } (the page's globals).
// Returns { form, tools, ready (a promise), unregister() }; form is null without WebMCP.
export function registerWebMcp(api, scope) {
  const win = scope.window || {}, nav = scope.navigator || {}, doc = scope.document || {};
  const call = (t) => (input) => api.call(t.name, input || {});
  const tm = win.toolManager;
  if (tm && typeof tm.registerTool === 'function') {
    const stop = new AbortController();
    const all = Promise.all(api.tools.map((t) => tm.registerTool({
      name: t.name,
      execute: async (input) => { try { return await call(t)(input); } catch (e) { return { error: e && e.message ? e.message : String(e) }; } },
      naturalLanguageProperties: { title: t.title, description: t.description, inputSchema: t.inputSchema, outputSchema: { type: 'object' }, annotations: { readOnlyHint: t.readOnly } },
    }, { signal: stop.signal })));
    if (typeof tm.waitForToolsUntil === 'function') tm.waitForToolsUntil(all);
    return { form: 'toolManager', tools: api.tools.length, ready: all, unregister: () => stop.abort() };
  }
  const mc = nav.modelContext || doc.modelContext || win.modelContext;
  const mcpTool = (t) => ({
    name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.readOnly },
    execute: async (input) => { try { return mcpContent(await call(t)(input)); } catch (e) { return webmcpError(e); } },
  });
  if (mc && typeof mc.registerTool === 'function') {
    const handles = api.tools.map((t) => mc.registerTool(mcpTool(t)));
    return { form: 'registerTool', tools: api.tools.length, ready: Promise.all(handles),
      unregister: () => {
        api.tools.forEach((t, i) => {
          const h = handles[i];
          if (h && typeof h.unregister === 'function') h.unregister();
          else if (typeof mc.unregisterTool === 'function') mc.unregisterTool(t.name);
        });
      } };
  }
  if (mc && typeof mc.provideContext === 'function') {
    const r = mc.provideContext({ tools: api.tools.map(mcpTool) });
    return { form: 'provideContext', tools: api.tools.length, ready: Promise.resolve(r),
      unregister: () => { if (typeof mc.clearContext === 'function') mc.clearContext(); else mc.provideContext({ tools: [] }); } };
  }
  return { form: null, tools: 0, ready: Promise.resolve(), unregister: () => {} };
}
