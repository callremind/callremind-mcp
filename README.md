# CallRemind MCP Server

Model Context Protocol (MCP) server for **CallRemind's AI voice calling**. Let any
AI agent (Claude, ChatGPT, Cursor, Claude Code, Codex, opencode…) place automated
voice calls, schedule reminders, and manage your agents, leads,
webhooks, and CEMAS emergency notifications — in English / Bahasa Malaysia.

There are **two ways** to use it:

| Path | Who it's for |
|------|--------------|
| **[Hosted endpoint](#hosted-endpoint-hosting-our-server)** — `https://mcp.callremind.my/mcp` | No setup. Add the remote URL to your client. |
| **[npm package / self-host](#self-host-npm-package)** — run it yourself | Full control; run stdio locally or HTTP/SSE. |

---

## Table of contents

- [Hosted endpoint](#hosted-endpoint-hosting-our-server)
- [Self-host (npm package)](#self-host-npm-package)
- [Configuration / Settings](#configuration--settings)
- [Client setup](#client-setup)
- [Tools](#tools)
- [Testing](#testing)

---

## Hosted endpoint (hosting our server)

No install needed — add the remote MCP server to any client. Sign in with your
**CallRemind account** (email one-time code, **Google**, or **GitHub**).

```
https://mcp.callremind.my/mcp
```

### Connect
- **Claude (desktop/app):** Settings → Connectors → Add custom connector → paste the URL → sign in.
- **ChatGPT:** Settings → Apps & Connectors → Advanced → Developer mode → add MCP connector → same URL.
- **Cursor:** add `https://mcp.callremind.my/mcp` as a remote MCP server → the client walks you through OAuth.
- **Any remote MCP client:** add the URL above (Streamable HTTP transport).

### Claude Code plugin
One-command install from our marketplace (adds the MCP server + a usage skill):

```
/plugin marketplace add callremind/callremind-claude-marketplace
/plugin install callremind@callremind
```

You can also install the plugin from the **community marketplace**:
`/plugin marketplace add anthropics/claude-plugins-community` then `callremind@claude-community`.

### Auth
- New accounts are created automatically and get **RM2 free credit**.
- OAuth consent + `/.well-known/oauth-*` discovery are served by the endpoint.
- Live setup/onboarding: <https://mcp.callremind.my/connect>

---

## Self-host (npm package)

### A. npm install + run

```bash
npm install -g callremind-mcp

# stdio (local clients)
CALLREMIND_API_KEY=your_key callremind-mcp

# HTTP/SSE (remote clients)
CALLREMIND_API_KEY=your_key CALLREMIND_MCP_PORT=8921 callremind-mcp index-sse.js
```

### B. From source

```bash
git clone git@github.com:callremind/callremind-mcp.git
cd callremind-mcp
npm install
cp .env.example .env      # set CALLREMIND_API_URL + CALLREMIND_API_KEY

npm start                  # stdio
npm run start:sse          # HTTP/SSE on http://0.0.0.0:8921/mcp
```

### C. Docker

```bash
docker build -t callremind-mcp .

# stdio
docker run --rm -e CALLREMIND_API_KEY=your_key callremind-mcp

# HTTP/SSE
docker run --rm -p 8921:8921 -e CALLREMIND_API_KEY=your_key callremind-mcp node index-sse.js
```

---

## Configuration / Settings

| Env var | Default | Description |
|---------|---------|-------------|
| `CALLREMIND_API_URL` | `https://api.callremind.my/v1` | CallRemind REST API base |
| `CALLREMIND_API_KEY` | *(none)* | Your `x-api-key` (required) |
| `CALLREMIND_MCP_PORT` | `8921` | HTTP/SSE port (`index-sse.js` only) |
| `CALLREMIND_MCP_HOST` | `0.0.0.0` | HTTP/SSE bind host |
| `CALLREMIND_MCP_ENDPOINT` | `/mcp` | HTTP/SSE MCP endpoint path |

> The **hosted endpoint** (`mcp.callremind.my/mcp`) manages these on our side — you
> only need `CALLREMIND_API_KEY` when self-hosting.

---

## Client setup (self-host)

### Claude Desktop

Edit `claude_desktop_config.json` (Claude Desktop → Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "callremind": {
      "command": "npx",
      "args": ["-y", "callremind-mcp"],
      "env": { "CALLREMIND_API_KEY": "your_key" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add callremind -- npx -y callremind-mcp
claude mcp add callremind -e CALLREMIND_API_KEY=your_key -- npx -y callremind-mcp
```

### Codex (OpenAI CLI)

```bash
codex mcp add callremind -- npx -y callremind-mcp
CALLREMIND_API_KEY=your_key codex
```

### ChatGPT (remote)

Use the [hosted endpoint](#hosted-endpoint-hosting-our-server): `https://mcp.callremind.my/mcp`.
ChatGPT discovers OAuth via `/.well-known/oauth-protected-resource` and signs you in.

### opencode

`opencode.json`:

```json
{
  "mcp": {
    "callremind": {
      "type": "local",
      "command": ["npx", "-y", "callremind-mcp"],
      "environment": { "CALLREMIND_API_KEY": "your_key" },
      "enabled": true
    }
  }
}
```

### Cursor

Cursor → Settings → MCP → Add server:

```json
{
  "mcpServers": {
    "callremind": {
      "command": "npx",
      "args": ["-y", "callremind-mcp"],
      "env": { "CALLREMIND_API_KEY": "your_key" }
    }
  }
}
```

### Generic HTTP/SSE

```
Transport: Streamable HTTP
URL:       http://<host>:8921/mcp
```

---

## Tools

| Tool | What it does |
|------|--------------|
| `sendNotificationCall` | One-way reminder call: phone + message + required voice. Use `suggestVoice` / `listNotificationVoices` to pick one; non-MCP fallback is Kokoro `af_heart` |
| `scheduleNotificationCall` | Schedule the same one-way reminder for a future date/time |
| `deleteScheduledCall` | Cancel/delete a scheduled reminder by its `token_id` |
| `getNotificationCallStatus` | Check the status of a queued call |
| `detectLanguage` | Detect which language a text is written in (ISO code, name, confidence) |
| `suggestVoice` | Detect the message language and return a recommended voice + provider list |
| `listNotificationVoices` | List all voice options with code, language, description and `sample_url` — use when the user asks "what voices can I use?" |
| `previewVoiceSample` | Play a short in-language sample clip for any voice |
| `previewNotificationVoice` | Synthesize custom text with a chosen voice |

Sample clips are served by the API at `https://api.callremind.my/sample-audio/<provider>/<voice>.wav` (no auth needed).

There is a **single** one-way call tool: `sendNotificationCall`. "Instant call"
and "quick call" in the portal are the same action, not two MCP tools. Voice
cloning is not exposed through MCP.

### Notification surface (published package)

The npm package and hosted endpoint expose the notification-only tools:
`sendNotificationCall`, `scheduleNotificationCall`, `getNotificationCallStatus`,
`listNotificationVoices`, `previewNotificationVoice`, `previewVoiceSample`, `suggestVoice`.

Voices include the local TTS models: **Kecil** (`ms_yati`, `ms_michael`, `ms_nicole`,
`ms_firdaus`), **Kucing** (`ms_elena`, `ms_omar`, ... plus `_expression` variants),
**Kitten** (`kt_<lang>_<voice>`, 16 languages) and **Tiny Voca Arabic**
(`ar_<voice>`, 8 MSA voices). Call `previewVoiceSample` with a voice id to get a
cached audio clip before placing a call.

---

## Testing

```bash
npm test   # node test-api.js  (hits /v1/profile with your key)
```

---

## Links

- **Repo:** `https://github.com/callremind/callremind-mcp`
- **npm:** `https://www.npmjs.com/package/callremind-mcp`
- **REST API:** `https://api.callremind.my/v1`
- **Hosted MCP:** `https://mcp.callremind.my/mcp`
- **Connect/onboarding:** `https://mcp.callremind.my/connect`
