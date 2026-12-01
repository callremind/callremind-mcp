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
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

// Local Malay TTS voices (Kecil + Kucing). Used to infer the provider for
// previewVoiceSample when the caller only passes a voice id.
const KECIL_VOICE_IDS = new Set(["ms_yati", "ms_michael", "ms_nicole", "ms_firdaus"]);
const KUCING_VOICE_IDS = new Set([
  "ms_elena", "ms_omar", "ms_gary", "ms_eda", "ms_gita", "ms_danial", "ms_arif", "ms_seri",
  "ms_elena_expression", "ms_omar_expression", "ms_gary_expression", "ms_eda_expression",
  "ms_gita_expression", "ms_danial_expression", "ms_arif_expression", "ms_seri_expression",
]);

function inferVoiceProvider(voice) {
  const id = String(voice || "").trim();
  if (KECIL_VOICE_IDS.has(id)) return "kecil";
  if (KUCING_VOICE_IDS.has(id)) return "kucing";
  if (/^kt_/.test(id)) return "kitten";
  if (/^ar_/.test(id)) return "arabic";
  if (id === "id_ID-news_tts-medium") return "piper";
  return "kokoro";
}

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
        code: voice.code ?? voice.id ?? voice.voice,
        sample_url: voice.sample_url ?? null,
        description: voice.description ?? null,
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
      voice: z.string().describe("Required voice id from listNotificationVoices or suggestVoice. Examples: ms_yati (Kecil Malay), ms_elena (Kucing Malay), af_heart (Kokoro English). Fallback is Kokoro af_heart."),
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
      voice: z.string().describe("Required voice id from listNotificationVoices or suggestVoice. Examples: ms_yati (Kecil Malay), ms_elena (Kucing Malay), af_heart (Kokoro English). Fallback is Kokoro af_heart."),
    }),
    execute: async (args) => formatResponse(await request("post", "/scheduled-calls", { ...args, goal: args.message })),
  });

  mcp.addTool({
    name: "deleteScheduledCall",
    description: "Cancel/delete a scheduled notification call so it is not placed. Use the token_id returned by scheduleNotificationCall. Only calls in your own account can be deleted; a call that has already been placed cannot be undone.",
    annotations: DESTRUCTIVE,
    parameters: z.object({
      token_id: z.string().min(1).describe("Identifier returned by scheduleNotificationCall."),
    }),
    execute: async ({ token_id }) => {
      try {
        await apiClient.delete(`/scheduled-calls/${encodeURIComponent(token_id)}`);
        return toText({ ok: true, deleted: true, token_id, message: "Scheduled call deleted. It will not be placed." });
      } catch (error) {
        return errorText(error, "delete", `/scheduled-calls/${encodeURIComponent(token_id)}`);
      }
    },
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
    description: "Use when the user asks what voices are possible / to list voice options. Returns each voice with its code, language, description and sample_url. Also used before choosing a voice for a call.",
    annotations: READ_ONLY,
    parameters: z.object({}),
    execute: async () => {
      const response = await request("get", "/tts/voices");
      if (response?.__error) return errorText(response.__error, response.__method, response.__path);
      return toText(safeVoices(response));
    },
  });

  mcp.addTool({
    name: "detectLanguage",
    description: "Detect which language a text is written in. Returns ISO 639-1 code, language name and confidence. Use before suggestVoice to choose a voice.",
    annotations: READ_ONLY,
    parameters: z.object({
      text: z.string().min(1).describe("Text to identify, in any language."),
      phone: z.string().optional().describe("Optional recipient phone for a country hint."),
    }),
    execute: async ({ text, phone }) => {
      try {
        const params = { text };
        if (phone) params.phone = phone;
        const r = await apiClient.get("/tts/detect-language", { params });
        return toText({ ok: true, ...(r.data?.data ?? r.data) });
      } catch (error) { return errorText(error, "get", "/tts/detect-language"); }
    },
  });

  mcp.addTool({
    name: "suggestVoice",
    description: "Detect the language of a reminder message and recommend a local voice provider (Kecil, Kucing, Kitten, Arabic, Kokoro, Piper, eSpeak). Returns the detected language, best voice with code, description and sample_url, alternatives, and warnings.",
    annotations: READ_ONLY,
    parameters: z.object({
      text: z.string().min(1).describe("Reminder text in any language."),
      phone: z.string().optional().describe("Optional recipient phone for a country hint."),
    }),
    execute: async ({ text, phone }) => {
      try {
        const params = { text };
        if (phone) params.phone = phone;
        const r = await apiClient.get("/tts/voice-suggestions", { params });
        return toText({ ok: true, ...(r.data?.data ?? r.data) });
      } catch (error) { return errorText(error, "get", "/tts/voice-suggestions"); }
    },
  });

  mcp.addTool({
    name: "previewNotificationVoice",
    description: "Generate a short audio preview for a fixed notification voice before using it in a call.",
    annotations: READ_ONLY,
    parameters: z.object({
      text: z.string().min(1).describe("Short text to synthesize."),
      provider: z.enum(["kecil", "kucing", "kitten", "arabic", "kokoro", "piper", "edge"]).default("kokoro").describe("Voice provider. Use kecil/kucing for Malay, kitten/arabic for the multilingual voices."),
      voice: z.string().optional().describe("Optional voice id; omit to use the provider default. Get suggestions from suggestVoice or listNotificationVoices."),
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

  mcp.addTool({
    name: "previewVoiceSample",
    description: "Return a short pregenerated sample clip (audio URL) for a notification voice, so it can be heard before placing a call. Samples are cached; the first request for a voice generates it. Omit voice to list the stored samples for a provider.",
    annotations: READ_ONLY,
    parameters: z.object({
      voice: z.string().optional().describe("Voice ID from listNotificationVoices, e.g. ms_yati or ms_elena. Omit to list sample URLs."),
      provider: z.enum(["kecil", "kucing", "kitten", "arabic", "kokoro", "piper"]).optional().describe("Voice provider; inferred from the voice when omitted."),
      refresh: z.boolean().optional().describe("Regenerate the cached sample before returning it."),
    }),
    execute: async ({ voice, provider, refresh }) => {
      const selectedProvider = provider || (voice ? inferVoiceProvider(voice) : undefined);
      if (!voice) {
        const response = await request("get", "/tts/preview", selectedProvider ? { provider: selectedProvider } : {});
        if (response?.__error) return errorText(response.__error, response.__method, response.__path);
        const data = response?.data ?? response;
        return toText({
          ok: true,
          samples: (data?.samples || []).map((s) => ({
            provider: s.provider, voice: s.voice, label: s.label, lang: s.lang, url: s.file_url,
          })),
        });
      }
      if (refresh) {
        const response = await request("post", "/tts/preview", {
          providers: selectedProvider ? [selectedProvider] : undefined,
          voice,
          force: true,
        });
        if (response?.__error) return errorText(response.__error, response.__method, response.__path);
        const data = response?.data ?? response;
        const row = (data?.samples || []).find((s) => s.voice === voice);
        return toText({ ok: true, url: row?.file_url ?? null, voice, provider: row?.provider ?? selectedProvider ?? null, cached: false });
      }
      const response = await request("get", "/tts/preview", { provider: selectedProvider, voice });
      if (response?.__error) return errorText(response.__error, response.__method, response.__path);
      const row = response?.data ?? response;
      return toText({ ok: true, url: row?.file_url ?? null, voice, provider: row?.provider ?? selectedProvider, cached: !!row?.cached });
    },
  });

  return mcp;
}
