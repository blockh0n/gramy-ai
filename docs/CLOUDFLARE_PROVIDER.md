# Cloudflare AI Gateway Provider Guide

Gramy AI uses **Cloudflare AI Gateway** (`cloudflare`) as its default production server-side AI provider via Cloudflare's unified OpenAI-compatible REST API (`/client/v4/accounts/{ACCOUNT_ID}/ai/v1/chat/completions`) routed through AI Gateway via the `cf-aig-gateway-id` header, isolated behind the `ServerAIProvider` interface.

All credentials stay strictly on the Node.js/Express backend and are never exposed to browser code, API responses, or Developer Playground diagnostics.

---

## 1. Required Cloudflare Account Settings

1. A Cloudflare account with **AI Gateway** enabled.
2. Your **Cloudflare Account ID** (found in the Cloudflare Dashboard URL or on the right-hand sidebar of the Workers & Pages / AI Gateway overview page).
3. Upstream provider access configured inside your AI Gateway (using your stored Google AI Studio Provider Key via BYOK in Cloudflare AI Gateway).

## 2. Creating or Identifying an AI Gateway

1. Open the Cloudflare Dashboard and navigate to **AI -> AI Gateway**.
2. Create a new gateway (or select an existing one).
3. Note the **Gateway ID** (slug), e.g. `gramy-gateway` or `default`.
4. Gramy AI sends requests to Cloudflare's unified REST API endpoint with the gateway header:

   ```text
   POST https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions
   Authorization: Bearer {CLOUDFLARE_API_TOKEN}
   cf-aig-gateway-id: {CLOUDFLARE_GATEWAY_ID}
   Content-Type: application/json
   ```

## 3. Required API Token Permissions

Create a scoped Cloudflare API Token under **My Profile -> API Tokens**:

- **AI Gateway -> Run** (required for authenticated AI Gateway routing).
- **Workers AI -> Read/Run** (if also using the **Cloudflare Workers AI** provider directly).
- Keep the token scoped to the target Cloudflare account only.
- Never commit real tokens to source control or place them in `VITE_*` variables.

## 4. Environment Variables

Configure these server-side environment variables (for example in `.env` locally or in your deployment secrets manager):

```env
AI_PROVIDER=cloudflare

CLOUDFLARE_ACCOUNT_ID=your-account-id
CLOUDFLARE_API_TOKEN=your-scoped-api-token
CLOUDFLARE_GATEWAY_ID=your-gateway-id
CLOUDFLARE_MODEL=google/gemini-3.8-flash
```

| Variable | Required when `AI_PROVIDER=cloudflare` | Default | Purpose |
| --- | --- | --- | --- |
| `AI_PROVIDER` | Optional (`cloudflare` is default) | `cloudflare` | Selects the active backend provider (`cloudflare`, `cloudflare-workers-ai`, or `mock`). |
| `CLOUDFLARE_ACCOUNT_ID` | Yes | None | Cloudflare Account ID used in the unified REST API URL. |
| `CLOUDFLARE_GATEWAY_ID` | Yes | None | Cloudflare AI Gateway slug sent via the `cf-aig-gateway-id` header. |
| `CLOUDFLARE_API_TOKEN` | Yes | None | Server-only Bearer token sent in the `Authorization` header. |
| `CLOUDFLARE_MODEL` | Optional | `google/gemini-3.8-flash` | Catalog model identifier sent in the Chat Completions request body. |
| `CLOUDFLARE_THINKING_LEVEL` | Optional | Model default | Optional thinking level override validated against the model's catalog capabilities (`MINIMAL`, `LOW`, `MEDIUM`, `HIGH`). Leave unset for `google/gemini-3.8-flash`. |
| `CLOUDFLARE_WORKERS_AI_MODEL` | Only for `cloudflare-workers-ai` | `@cf/zai-org/glm-4.7-flash` | Direct Workers AI model identifier (`@cf/zai-org/glm-4.7-flash` or `@cf/google/gemma-4-26b-a4b-it`). |

## 5. Default Provider Readiness & Error Behavior

1. By default (including fresh installations when `AI_PROVIDER` is unset), Gramy AI starts with `AI_PROVIDER=cloudflare`.
2. Configure `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_GATEWAY_ID`, and `CLOUDFLARE_API_TOKEN`, then restart the Gramy backend server.
3. Verify readiness via `GET /api/health` (or Developer Playground `Alt+P`):
   - `activeProvider`: `"cloudflare"`
   - `model`: `"google/gemini-3.8-flash"`
   - `configurationStatus`: `"ready"`
4. Note: If any required Cloudflare AI Gateway variable is missing, readiness reports `"unconfigured"` and inference requests return HTTP `503` with a normalized `INVALID_CONFIG` error. Gramy AI never silently falls back to `mock` or switches providers automatically.

## 6. Supported Providers

Gramy AI exposes exactly three AI providers:

| Provider ID | Display Name | Description |
| --- | --- | --- |
| `cloudflare` | Cloudflare AI Gateway | Unified AI access through Cloudflare AI Gateway. |
| `cloudflare-workers-ai` | Cloudflare Workers AI | Direct access to models hosted on Cloudflare Workers AI. |
| `mock` | Mock Provider | Built-in local responses for offline development and testing. |

For offline development and testing without external credentials, explicitly set `AI_PROVIDER=mock` or switch to **Mock Provider** in **Application Settings -> AI Assistant**.

## 7. Supported Cloudflare AI Gateway Models

All five Google AI models are registered under the **Cloudflare AI Gateway** provider in `shared/aiModelCatalog.ts` using your Cloudflare AI Gateway's stored Google AI Studio Provider Key (BYOK):

| Display Name | Internal Catalog ID | Gateway Model Identifier | Supported Thinking Levels | Default Thinking Level |
| --- | --- | --- | --- | --- |
| Gemini 3.8 Flash | `cloudflare-gemini-3-8-flash` | `google/gemini-3.8-flash` | Preserved existing config (none sent) | `null` |
| Gemini 3.1 Flash-Lite | `cloudflare-gemini-3-1-flash-lite` | `google/gemini-3.1-flash-lite` | `MINIMAL`, `LOW`, `MEDIUM`, `HIGH` | `LOW` |
| Gemini 3.5 Flash-Lite | `cloudflare-gemini-3-5-flash-lite` | `google/gemini-3.5-flash-lite` | `MINIMAL`, `LOW`, `MEDIUM`, `HIGH` | `LOW` |
| Gemma 4 26B A4B Instruct | `cloudflare-gemma-4-26b-a4b-it` | `google/gemma-4-26b-a4b-it` | `MINIMAL`, `HIGH` | `MINIMAL` |
| Gemma 4 31B IT | `cloudflare-gemma-4-31b-it` | `google/gemma-4-31b-it` | `MINIMAL`, `HIGH` | `MINIMAL` |

Notes on structured JSON output and model capabilities:
- `CloudflareAIProvider` reads capabilities directly from `shared/aiModelCatalog.ts` rather than a duplicate provider-only table.
- `CloudflareAIProvider` always appends a JSON-only contract reminder to the system message and validates every reply through `shared/companionResponseContract.ts`.
- `response_format: { "type": "json_object" }` is enabled only for catalog models whose capabilities declare `supportsJsonObjectMode: true` (and omitted for models without verified JSON mode support or unlisted custom models).
- For models with configured thinking levels, `CloudflareAIProvider` sends `reasoning_effort` (`minimal`, `low`, `medium`, `high`). For `google/gemini-3.8-flash`, `reasoning_effort` is omitted to preserve its existing routing and payload behavior.
- Diagnostics distinguish `requestedModel` (sent to Cloudflare AI Gateway) from `reportedModel` (returned in the Gateway/upstream JSON response, or `null` if omitted).

---

## 8. Provider vs Model & Runtime Switching

Gramy AI separates **AI Provider** (infrastructure) from **AI Model**:

- **`AI_PROVIDER`** selects the startup API infrastructure (`cloudflare`, `cloudflare-workers-ai`, or `mock`; defaults to `cloudflare`).
- **`CLOUDFLARE_MODEL`** (`google/gemini-3.8-flash`) configures the model used when Cloudflare AI Gateway (`cloudflare`) is active.
- **`CLOUDFLARE_WORKERS_AI_MODEL`** (`@cf/zai-org/glm-4.7-flash`) configures the model used when Cloudflare Workers AI (`cloudflare-workers-ai`) is active.

### Switching Providers at Runtime

In development environments, open **Application Settings -> AI Assistant** to switch between **Cloudflare AI Gateway**, **Cloudflare Workers AI**, and **Mock Provider** (and their respective models) without editing `.env` or restarting the backend:

- Settings queries `GET /api/providers` and requests changes through `POST /api/providers/active` and `POST /api/providers/model` (with the `X-Gramy-Dev-Controls: 1` developer header).
- Normal chat requests (`POST /api/companion/respond`) never send a provider or model identifier from the browser — the backend always routes using its current active provider and model.
- **In-flight safety**: Requests already in flight finish with the provider and model they started on; new requests immediately use the newly selected provider/model.
- **Restart behavior**: Backend runtime provider selection is held strictly in process memory and resets to `AI_PROVIDER` when the server restarts. `.env` is never modified automatically.
- **Legacy migration**: Legacy configurations or persisted client selections referencing the removed standalone Google AI Studio provider are deterministically migrated to `cloudflare`, preserving supported Google models where possible and defaulting to `google/gemini-3.8-flash` otherwise.
- **Readiness semantics**: Provider status (`Ready`, `Unconfigured`, `Error`) reflects **local server configuration readiness** only — it does not make live inference test calls and does not guarantee upstream model availability or billing status.
- **Production protection**: Runtime provider endpoints are disabled by default when `NODE_ENV=production` (returning HTTP `403 FORBIDDEN`).
