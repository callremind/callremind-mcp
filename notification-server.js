import { FastMCP } from "fastmcp";
import axios from "axios";
import { z } from "zod";

const originalError = console.error;
console.log = (...args) => originalError(...args);
console.info = (...args) => originalError(...args);
console.warn = (...args) => originalError(...args);

const BASE_URL = process.env.CALLREMIND_API_URL || "https://api.callremind.my/v1";
const API_KEY = process.env.CALLREMIND_API_KEY;
if (!API_KEY) originalError("CRITICAL: CALLREMIND_API_KEY environment variable is not set.");

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const EXTERNAL_ACTION = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
const apiClient = axios.create({
  baseURL: BASE_URL,
  timeout: 85_000,
  headers: { "Content-Type": "application/json", "x-api-key": API_KEY },
});

function toText(value) {
  return JSON.stringify(value);
}

function safeResult(value) {
  const source = value?.data && typeof value.data === "object" ? value.data : value;
  const out = { ok: value?.ok !== false };
  for (const key of ["call_id", "token_id", "status", "queued", "accepted", "message", "created_at", "scheduled_for"]) {
    if (source?.[key] !== undefined) out[key] = source[key];
  }
  if (out.call_id === undefined && out.token_id === undefined && source?.id !== undefined) out.call_id = source.id;
  return out;
}

function safeVoices(value) {
  const data = value?.data ?? value ?? {};
  const result = {};
  for (const [provider, block] of Object.entries(data)) {
    const voices = Array.isArray(block?.voices) ? block.voices : [];
    result[provider] = {
      provider: block?.provider ?? provider,
      voices: voices.map((voice) => ({
        id: voice.id ?? voice.voice,
        label: voice.label ?? voice.name,
        lang: voice.lang ?? voice.language,
        gender: voice.gender,
      })).filter((voice) => voice.id),
    };
  }
  return { ok: true, data: result };
}

function errorText(error, method, path) {
  const status = error.response?.status ?? null;
  const body = error.response?.data;
  const message = body?.error?.message || body?.message || body?.detail || error.message || "CallRemind request failed.";
  return toText({
    ok: false,
    error: {
      message,
      status,
      code: error.code ?? null,
      endpoint: `${method.toUpperCase()} ${path}`,
      hint: status === 401 || status === 403
        ? "Reconnect CallRemind and try again."
        : status === 402
          ? "The account does not have enough CallRemind balance."
          : error.code === "ECONNABORTED" || error.code === "ETIMEDOUT"
            ? "CallRemind timed out before confirming the request. Check notification status before retrying."
            : "Check the phone format, message, voice, and CallRemind service status.",
    },
  });
}

async function request(method, path, payload) {
  try {
    const response = method === "get"
      ? await apiClient.get(path, { params: payload })
      : await apiClient[method](path, payload);
    return response.data;
  } catch (error) {
    return { __error: error, __method: method, __path: path };
  }
}

function formatResponse(response) {
  if (response?.__error) return errorText(response.__error, response.__method, response.__path);
  return toText(safeResult(response));
}

export function createServer(name = "CallRemind Notification MCP", opts = {}) {
  const mcp = new FastMCP({
    name,
    version: "2.0.0",
    ...(opts.auth ? { auth: opts.auth } : {}),
    ...(opts.oauth ? { oauth: opts.oauth } : {}),
  });

  mcp.addTool({
    name: "sendNotificationCall",
    description: "Send a one-way phone notification. The recipient hears the supplied message and the call then ends; this tool does not start an interactive conversation. Provide the destination phone in E.164 format and the exact message to speak.",
    annotations: EXTERNAL_ACTION,
    parameters: z.object({
      phone: z.string().describe("Destination phone number in E.164 format, for example +60123456789. This is required to place the call."),
      message: z.string().min(1).describe("Exact message the recipient will hear."),
      voice: z.string().optional().describe("Voice ID returned by listNotificationVoices."),
      from_number: z.string().optional().describe("Optional caller ID in E.164 format."),
    }),
    execute: async (args) => formatResponse(await request("post", "/calls/quick-call", args)),
  });

  mcp.addTool({
    name: "scheduleNotificationCall",
    description: "Schedule a one-way phone notification for a future time. The recipient hears the supplied message and the call then ends; this tool does not start an interactive conversation.",
    annotations: EXTERNAL_ACTION,
    parameters: z.object({
      phone: z.string().describe("Destination phone number in E.164 format."),
      message: z.string().min(1).describe("Exact message the recipient will hear."),
      datetime: z.string().describe("Scheduled time as an ISO 8601 datetime."),
      voice: z.string().optional().describe("Voice ID returned by listNotificationVoices."),
    }),
    execute: async (args) => formatResponse(await request("post", "/scheduled-calls", { ...args, goal: args.message })),
  });

  mcp.addTool({
    name: "getNotificationCallStatus",
    description: "Check the status of a notification call after a notification tool returns a call identifier. Use this before retrying an ambiguous request.",
    annotations: READ_ONLY,
    parameters: z.object({ call_id: z.string().describe("Call identifier returned by a notification tool.") }),
    execute: async ({ call_id }) => formatResponse(await request("get", `/calls/status/${encodeURIComponent(call_id)}`)),
  });

  mcp.addTool({
    name: "listNotificationVoices",
    description: "List the fixed voices available for one-way notification calls, including language, voice ID, and gender when provided.",
    annotations: READ_ONLY,
    parameters: z.object({}),
    execute: async () => {
      const response = await request("get", "/tts/voices");
      if (response?.__error) return errorText(response.__error, response.__method, response.__path);
      return toText(safeVoices(response));
    },
  });

  mcp.addTool({
    name: "previewNotificationVoice",
    description: "Generate a short audio preview for a fixed notification voice before using it in a call.",
    annotations: READ_ONLY,
    parameters: z.object({
      text: z.string().min(1).describe("Short text to synthesize."),
      provider: z.enum(["kokoro", "piper", "edge"]).default("kokoro").describe("Voice provider."),
      voice: z.string().optional().describe("Voice ID returned by listNotificationVoices."),
    }),
    execute: async (args) => {
      const response = await request("post", "/tts/generate", args);
      if (response?.__error) return errorText(response.__error, response.__method, response.__path);
      const data = response?.data ?? response;
      return toText({
        ok: true,
        data: {
          file_url: data.file_url,
          provider: data.provider ?? args.provider,
          voice: data.voice ?? args.voice,
          format: data.format,
        },
      });
    },
  });

  return mcp;
}
