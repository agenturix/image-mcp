# Goose startup failure: npm root-package collision

Issue: gpt-image-mcp-abe. Verified locally on 2026-10-19.

**Superseded correction:** the source launcher used in this first investigation
was rejected for production. The root-package collision evidence remains valid,
but the final live configuration now uses the published package via version-pinned
`bun x`, not this checkout. See [production runtime evidence](ehc-production-runtime-evidence.md)
for the registry archive audit, build-time/runtime distinction and final correction.

## Scope and environment

- Personal checkout: /home/jmercier/Codes/me/image-mcp, branch main.
- Goose 1.47.0; Node 22.22.2; npm 10.9.7; Bun 1.3.12.
- No dependency install, release, identity change, image generation or Azure
  inference request was needed. No secrets are included in this report.

## Locations discovered using goose info

- Configuration: /home/jmercier/.config/goose/config.yaml.
- Session DB: /home/jmercier/.local/share/goose/sessions/sessions.db.
- Host logs: /home/jmercier/.local/state/goose/logs.
- Error evidence: cli/2026-10-19/20261019_133015.log, lines 17, 34, 49,
  69, 104, 113 and 119 at inspection time. Those records identify imagemcp,
  the checkout working directory, and the shell's command-not-found stderr.
- Corresponding npm evidence:
  /home/jmercier/.npm/_logs/2026-10-19T12_23_32_981Z-debug-0.log:
  requested @bioinfornatics/image-mcp@0.4.0, cwd is the checkout, exit 127.
- Desktop operational log observed on this Linux host:
  /home/jmercier/.config/Goose/logs/main.log.

These are local observations, not promises about paths on another installation.
Goose logs rotate; inspect retained evidence promptly. LLM request logs and
session DB can contain full conversation data and are unnecessary for this fix.

## First divergent boundary

The same offline command was executed with the same runtime and environment:

| Invocation | Checkout cwd | /tmp cwd |
|---|---|---|
| npx --offline --yes @bioinfornatics/image-mcp@0.4.0 --version | 127, command not found | 0, image-mcp 0.4.0 |
| npx --offline --yes --package=@bioinfornatics/image-mcp@0.4.0 -- image-mcp --version | 127 | 0 |
| absolute bin/start.sh --version | 0 | 0 |

The cached package's dist/main.js and .bin/image-mcp symlink both exist;
main.js is executable (0755). No global image-mcp command is installed, but
npx does not require one when its package-specific bin path is selected.

A PATH probe through npm exec shows that the checkout invocation contains
only local/ancestor .bin directories and system paths, whereas /tmp also
includes /home/jmercier/.npm/_npx/2faa91bd46cb7e6a/node_modules/.bin.

The installed libnpmexec implementation confirms why: missingFromTree queries
packageName in Arborist's tree inventory and accepts an exact pkgid match,
including the root package. That bypasses needInstall and the branch adding
the cache .bin directory. The checkout's own bin is not installed as a
self-link in node_modules/.bin, so the shell cannot find it.

Verdict: npm exec local-root resolution is the first divergent boundary.
Goose preserves the child failure; cached packaging and Azure authentication
are not responsible for this initialization error. Node/npm deterministic
runtime probe passed cwd preservation, exit 37, missing-module exit 1 and
npm --prefix. Hermit was not in this failing command chain; no verdict about
unrelated Hermit processes or CI is inferred.

## Applied correction

Only the imagemcp block in the user's Goose config was changed:

- cmd: npx -> /home/jmercier/Codes/me/image-mcp/bin/start.sh.
- Removed only the npx prefix arguments --yes and the package spec.
- Preserved the base URL, deployment gpt-image-2, --transport stdio,
  env_keys, timeout and all other extension settings.
- Original config backed up in the same directory as
  config.yaml.before-image-mcp-20261019-142802.bak (0600).
- Parsed YAML comparison verified exactly the intended delta. The replacement
  was atomic; no credential was printed or copied into source.

The existing launcher runs source rather than potentially stale dist and
anchors its cwd. Bun must remain available on the host PATH and the local
checkout must remain present. This is a local-development fix, not a claim
that all end-user npx installations need changing.

## Verification

- Red config assertion demonstrated the original cwd-sensitive npx command;
  green assertion confirmed the absolute launcher and preserved argv.
- MCP initialize (protocol 2025-03-26), tools/list (five tools), and provider_list
  passed via the launcher from both checkout and /tmp, using fake credentials
  and no provider network requests. stdout contained JSON-RPC only.
- Unknown CLI argument returned exit 1 from both cwd values (negative control).
- Eight permanent launcher regression tests cover version, default stdio,
  CLI flag forwarding and failure propagation from both cwd values.
- The real extension was enabled successfully in this Goose session after
  the config change; its tools became available. Its provider_list returned
  active provider azure and default model gpt-image-2.
- Quality gates: bun test -> 986 pass, 2 skip, 0 fail; aggregate coverage
  97.15% lines / 91.61% functions. Type-check passes. Lint passes with
  0 errors and 110 non-blocking warnings.
- Provider authentication/inference and unrelated CI execution are not tested.

## Logging and OTel findings

image-mcp currently logs to stderr in stdio mode (src/main.ts,
secret-loader.ts, stdio.bootstrap.ts). No application log file writer or
OpenTelemetry SDK/exporter was found in source or package.json. Neither
~/.local/state/image-mcp nor ~/.local/state/gpt-image-mcp exists on this host.
getXdgPaths exposes a stateHome helper, not a logging destination.

src/telemetry/image-observability.ts returns usage and public-cost metadata,
not exported spans/logs. HTTP /metrics uses prom-client, not OTLP, and is
not exposed by the active stdio-only process.

No otel_exporter_otlp_endpoint was set in Goose config, and no OTEL_* variable
was present in the examined Goose ACP/desktop backend process environments.
No collector process was observed. Therefore no configured OTLP destination
was identified for this incident. Goose structured logs have span context;
that alone is not proof of external export. No external telemetry was enabled.

## Documentation verification

Goose-specific command, extension fields, log locations and OTLP setting were
checked against these official documents before editing config:

- https://goose-docs.ai/docs/guides/goose-cli-commands
- https://goose-docs.ai/docs/guides/config-files
- https://goose-docs.ai/docs/guides/logs
- https://goose-docs.ai/docs/guides/environment-variables
