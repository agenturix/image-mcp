# Published image-mcp: build-time/run-time investigation

Issue: gpt-image-mcp-ehc. Verified 2026-10-19 on Linux, Node 22.22.2,
npm 10.9.7, Bun 1.3.12, pnpm 10.33.0. Supersedes the development-source
workaround in gpt-image-mcp-abe. No publication, version change, push or paid
inference request was performed.

## Actual published artifact, not checkout output

Fetched the npmjs version metadata and tarball for
@bioinfornatics/image-mcp@0.4.0, independently of the checkout:

- Tarball: https://registry.npmjs.org/@bioinfornatics/image-mcp/-/image-mcp-0.4.0.tgz
- Registry integrity verified against the downloaded bytes:
  sha512-fnppOacbWNjUPrj8nq9fKtMrcS/Gra7KDmcf3I/ZMbTdxsYx4QCvSjE9hqLpvZ+17O7AK3YWj/ukkVVvzQnYuw==
- 146 files. Both image-mcp and gpt-image-mcp bin entries resolve to dist/main.js.
- dist/main.js is 9201 bytes, mode 0755, first line #!/usr/bin/env node.
- dist/main.js SHA-256: d77b4cd867e42a0a4b77c2bf3ab8a5c9558e9ab32b8a80e977de653bc91eac06.
- Its compiled CLI/config imports are present. No src/, test/, node_modules/
  or .env was found in the archive.

Conclusion: **the production archive does not lack its declared executable**.
A package bin declaration alone would not establish that, but the actual
archive contents and subsequent execution do.

## Build time is not run time

| Boundary | What actually runs | Dependencies/artifacts |
|---|---|---|
| Publisher build | bun run build -> tsc -> postbuild chmod | source, TypeScript devDependency, Bun |
| Publisher pack | prepack -> bun run build | already-built JavaScript included by files allowlist |
| CI publication | explicit build, then npm publish --ignore-scripts | build occurs before publication even though publish hooks are disabled |
| Registry installation | unpack tarball, install runtime deps, create bin links | no image-mcp preinstall/install/postinstall/prepare hook |
| Package runner | locate bin link, execute dist/main.js | Node shebang; no compiler or checkout source |

prepack/prepublishOnly in the delivered package.json do not mean compilation
happens on a normal registry consumer install. Adding postinstall compilation
would be wrong: TypeScript/source are not shipped as runtime requirements.
Bun is the launcher for bun x; without --bun, it honors the shipped Node
shebang. pnpm dlx installs into a temporary package environment. keytar is an
optional native dependency and its own installation script is separate from
image-mcp compilation; no optional build approval was enabled for pnpm.

## First divergent boundary: npx local root selection

| Command, pinned to published 0.4.0 | Matching checkout cwd | Foreign /tmp cwd |
|---|---|---|
| npx --offline --yes @bioinfornatics/image-mcp@0.4.0 --version | 127, command not found | 0 |
| bun x @bioinfornatics/image-mcp@0.4.0 --version | 0 | 0 |
| pnpm dlx @bioinfornatics/image-mcp@0.4.0 --version | 0 | 0 |

npm's libnpmexec matches the checkout root's exact pkgid in Arborist's
inventory and considers it already installed. It consequently skips adding
the npx cache .bin directory to PATH. The checkout has no .bin/image-mcp
self-link; the shell cannot find the command. Explicit --package also failed
with the same cwd. The correct cache symlink and shipped compiled file exist.

This is a **run-time resolution error**, not a missing build artifact, not an
Azure credential error and not a need to install the command globally.
Production invocation can be tested from a development cwd without being
allowed to execute development source.

## Production correction actually in use

The live Goose imagemcp entry now uses:

- cmd: bun
- args prefix: x, @bioinfornatics/image-mcp@0.4.0
- Existing Azure base URL, deployment gpt-image-2, --transport stdio,
  env_keys and timeout preserved. No credential printed or altered.
- No command/argument references the development checkout.
- Configuration backup: config.yaml.before-production-image-mcp-20261019-143640.bak,
  next to the Goose configuration, mode 0600. Parsed YAML delta verified.

After disabling the source-launched extension and enabling the published one,
provider_list responded azure / gpt-image-2 in the actual Goose session.
The running child is Node executing
/tmp/bunx-1000-@bioinfornatics/image-mcp@0.4.0/node_modules/.bin/image-mcp,
not bun run src/main.ts. Root and foreign probes independently identified
cache/dist runtime paths for Bun and pnpm.

This addresses the observed collision while keeping the production package
runner. npx remains supported in a consumer environment without the matching
root-package collision; the npm resolver itself has not been patched.

## Separate packaging defect corrected for a future release

Published 0.4.0 additionally contains bin/start.sh, whose command runs
src/main.ts even though src/ is excluded. This development launcher is not the
bin entrypoint used by npx/bun x/pnpm dlx, so it did **not** cause exit 127.
Nevertheless it is an invalid runtime artifact. Removed it from the files
allowlist; kept the actual local development file and both dist bin entries.
The candidate archive now contains 145 files. Published 0.4.0 is immutable and
still contains that unused file; the cleanup is not deployed until a new release.

## Consumer tests: real registry and freshly built candidate

Extended bin/verify-npm-consumer.mjs:

- Default mode runs prepack/build, then audits the candidate archive.
- --published fetches the registry archive from a foreign cwd instead of
  rebuilding repository source. This distinguishes a release artifact from
  a potentially patched checkout.
- Both modes install with --omit=dev into a separate temporary consumer.
- Runtime PATH is restricted to Node, npm/npx and sh, without Bun, TypeScript
  or checkout executables. Runtime dependencies only; source/compiler absence
  and absence of image-mcp install-time build hooks are asserted.
- CLI version, MCP initialize (2025-03-26), five tools and provider_list are
  checked through npx and separately through direct Node/dist invocation.
- npm audit found zero vulnerabilities in both test installations.

Both complete consumer checks passed with installation lifecycle enabled.
The published check did not execute the checkout's prepack/build.
The candidate did execute prepack/build before installing into the isolated
runtime. This directly demonstrates the build-time/run-time boundary.

Additional published-package matrix passed initialize, tools/list,
provider_list and JSON-RPC-only stdout for bun x and pnpm dlx from checkout
and /tmp, and npx from /tmp. Unknown CLI arguments returned exit 1 through
Bun and pnpm from both directories. Fake keys were used; no inference request.
Four permanent package-contract tests protect the compiled bin entries,
exclusion of the development launcher, absence of install-time compiler hooks
and separation of TypeScript build dependencies from runtime imports. Three
additional consumer-check tests cover published-mode failure propagation and
direct Node protocol success/failure. Existing audit-failure stub now creates
the installed manifest required by the new runtime assertions.

Final quality gates: 993 pass, 2 skip, 0 fail; coverage 97.15% lines / 91.61%
functions. Type-check passes; lint has zero errors and 110 warnings. Changed
JavaScript/TypeScript formatting and git diff whitespace checks pass.

## Scope and remaining limits

The initial logs/OTel findings remain unchanged: failure stderr and exit code
are in Goose/npm logs; no OTLP exporter or configured destination was found.
No production telemetry was enabled to debug this command-resolution issue.

GitHub Packages tarball, remote CI execution and Azure inference were not
verified. The registry artifact verified here is npmjs 0.4.0. A clean npmjs
read was possible without user registry credentials; identity stayed personal
bioinfornatics. User npmrc contained a literal auth entry (value not exposed);
consumer checks use empty npmrc files rather than inheriting it. No credential
or registry configuration was changed.

## References verified

- https://docs.npmjs.com/cli/v10/using-npm/scripts — lifecycle and publisher/consumer distinction.
- https://bun.com/docs/cli/bunx — pinned version selects cached package; Node shebang unless --bun.
- https://pnpm.io/cli/dlx — temporary package environment; local pnpm help corroborated flags.
- https://goose-docs.ai/docs/guides/config-files — stdio cmd/args/env_keys schema.

The existing CI npm-consumer job uses the strengthened candidate checker.
Published-mode validation was run locally; no remote CI run is claimed.
