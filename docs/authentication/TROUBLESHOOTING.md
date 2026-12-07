# Authentication troubleshooting

| Symptom | Meaning and action |
|---|---|
| `IMAGE_API_KEY is required` | `api_key` mode was selected; supply the key securely or choose `azure_cli`. |
| Azure CLI executable/session unavailable | Install Azure CLI and run `az login --tenant <tenant>`, then `az account show`. |
| Azure CLI wrong tenant | Set `IMAGE_AZURE_TENANT_ID` and sign in to that tenant. |
| Azure 401 | Credential/token rejected; renew CLI login or check OBO app configuration. |
| Azure 403 | Authentication succeeded but Azure RBAC/model access is insufficient. |
| MCP 401 + `invalid_token` | Acquire a fresh token for the exact configured MCP audience. |
| MCP 403 + `insufficient_scope` | Client consent/token lacks `mcp.access`. |
| OBO interaction required | Administrator/user consent or Conditional Access interaction is required. |
| OBO unavailable | Verify tenant, server app ID, confidential credential and Entra availability. |

Never paste access tokens or client secrets into bug reports. Use correlation IDs and sanitized logs.

## Goose exits before MCP initialization: command not found

If the error is `process quit before initialization: stderr = sh: ... image-mcp: ...`
and npm exits with code 127, first investigate command resolution, not Azure
credentials. The image server has not started yet.

1. Run `goose info` to find the actual configuration and logs directories. Inspect
   only the affected extension block; do not share secret files or raw configuration.
2. Look for `failed to start extension` and the child stderr in the dated CLI or
   server logs. Match them with `~/.npm/_logs/*-debug-0.log`, which records the npm
   argv, working directory and exit code. Logs can contain sensitive data: redact
   them before sharing.
3. Compare the configured npx invocation from the checkout and from an unrelated
   directory. With npm 10, when the requested package name/version matches the
   checkout's root package, npm can consider it installed locally without adding
   the npx cache to PATH. The root package does not have a self-link in
   `node_modules/.bin`, so its command cannot be found. A valid downloaded binary
   in the npx cache does not prevent this failure. Adding `--package` alone does
   not resolve this case.
4. Keep production on the **published package**, not a checkout launcher. Use
   version-pinned `bun x @agenturix/image-mcp@0.5.0` or
   `pnpm dlx @agenturix/image-mcp@0.5.0` (Options H/I in
   [the Goose example](../../examples/goose-config.yaml)). Both were verified
   to run cached compiled JavaScript from the checkout and a foreign cwd.
   Alternatively, run npx from a directory without the matching root package.
   Preserve server flags and credential references. `bin/start.sh` is only
   appropriate when explicitly testing development source, never as a
   production fix.
5. Verify MCP `initialize`, `tools/list` and `provider_list`; no image generation
   or paid provider request is necessary to establish that startup is fixed.

### Build-time and run-time checks

The publisher runs TypeScript compilation before packing; prepack invokes
build, and the CI publish jobs build explicitly before their ignore-scripts
publication. The resulting archive must contain dist/main.js, its Node
shebang, executable mode and all runtime modules. A package.json bin entry
alone does not prove the target was included.

Registry installation does not invoke this package's prepack/prepublishOnly
hooks. There is deliberately no install/postinstall build hook. Consumers do
not need TypeScript or checkout sources; the runner links the shipped compiled
entrypoint into its binary directory. Do not add a runtime build hook to fix a
command-resolution problem.

Use node bin/verify-npm-consumer.mjs --published to audit the registry archive;
without --published the check builds and tests a new candidate instead. Both
install into a separate consumer with --omit=dev and a runtime PATH without
Bun or TypeScript, then test npx and direct Node MCP initialization. The
published 0.4.0 archive passed; the local candidate additionally removes the
source-only bin/start.sh file. That packaging cleanup requires a future release
and does not modify the already-published version.

See [production runtime evidence](../release-evidence/ehc-production-runtime-evidence.md).

### Logs and OpenTelemetry are different

In stdio mode, image-mcp sends NestJS logs and secret-loader diagnostics to
**stderr**, reserving stdout for JSON-RPC. It currently does not create an
image-mcp log file or implement an OpenTelemetry SDK/exporter. The
`src/telemetry/image-observability.ts` module normalizes usage and estimates
public cost for tool responses; its name does not imply OTLP export. Prometheus
metrics exposed by the HTTP transport are also not an OTLP destination.

Goose has its own logs and optional OpenTelemetry export. Check Goose's
`otel_exporter_otlp_endpoint` setting and the running host's `OTEL_*` environment
before assuming a collector exists. With neither configured, there is no
identified OTLP destination to inspect. Do not enable message-content capture
or external telemetry merely to diagnose an executable-resolution failure.

Official references: [CLI commands](https://goose-docs.ai/docs/guides/goose-cli-commands),
[configuration](https://goose-docs.ai/docs/guides/config-files),
[logs](https://goose-docs.ai/docs/guides/logs),
[observability environment](https://goose-docs.ai/docs/guides/environment-variables).

Verified incident evidence: [Goose npx root-package collision](../release-evidence/abe-goose-startup-evidence.md).

## Azure image deployments and runtime routing

IMAGE_DEPLOYMENT selects the default Azure image deployment. The router uses that default when model is omitted, the Microsoft MAI /mai/v1 adapter for MAI-Image-2.5, and the Azure OpenAI-compatible image endpoint for gpt-image-2. Unknown models are rejected before inference.

Both deployments must exist in the configured Foundry resource. provider_list shows the effective default and selectable models. MAI uses its own dimensions and PNG output without an explicit quality level; GPT Image 2 uses its documented quality and resolution options.

If a request fails, verify the exact deployment names, endpoint, authentication mode and access to the selected deployment.
