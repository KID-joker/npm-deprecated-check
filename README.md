<h1 align="center">npm-deprecated-check</h1>
<p align="center">Check npm deprecations and Node.js compatibility from the CLI or an agent skill.</p>

## Preview

<p align="center"><img src="./assets/preview.png" /></p>

## Requirements

The current version requires Node.js 22 or higher.

## Install

```bash
npm install -g npm-deprecated-check
```

## Features

- Check the packages of current project, global or specified is deprecated.
- According to the version range of lockfile and package.json.
- Additionally checks if the running node version reached End Of Life.
- Return the minimum upgradable version.
- Check if the current environment meets the Node.js version range required for dependency operation.
- Calculate the minimum Node.js version required across all dependencies.
- Suggest compatible dependency versions when Node.js version requirements are not met.
- Check Node.js version compatibility for a project or package when upgrading or downgrading Node.js.
- JSON output for scripts, CI, and coding agents.
- Agent skill for interpreting findings, researching replacements, and carrying out requested migrations.
- Optional MCP Server support for clients that consume tools through MCP.

## AI Agent Skill

For coding agents with terminal access, use the bundled [npm-deprecated-check skill](skills/npm-deprecated-check/SKILL.md). It runs the CLI, interprets dependency and Node compatibility results, verifies replacement candidates, and guides requested migrations. The deterministic checking logic stays in the CLI; the skill supplies the workflow.

After installing a release containing the skill and JSON support, install the skill into Codex:

```bash
npm install -g npm-deprecated-check
mkdir -p ~/.codex/skills
cp -R "$(npm root -g)/npm-deprecated-check/skills/npm-deprecated-check" ~/.codex/skills/
```

From a source checkout, build with `npm run build` and copy `skills/npm-deprecated-check` into your agent's skill directory. Use the built `node /absolute/path/to/npm-deprecated-check/bin/ndc.mjs` when testing unreleased changes.

Example requests:

- "Check this project's deprecated dependencies and recommend maintained replacements."
- "Check whether this monorepo's dependencies support Node 24."
- "Replace deprecated dependencies and run the relevant tests."

The skill requires terminal and registry access. MCP remains available for clients that use the MCP protocol.

## JSON Output

All five checking commands accept `--json`. Stdout contains one JSON document without colors, progress spinners, or an additional Node EOL banner:

```bash
ndc current --json
ndc current --project-path /absolute/path/to/project --deep --json
ndc package request --range '^2.88.0' --json
ndc compat --node 24 --json
ndc compat esbuild --node 24 --json
ndc global --manager pnpm --json
ndc node --json
```

`current` and `compat` accept `--project-path` (relative or absolute); the default is the current directory. Each project uses its own lockfile, or a parent lockfile within the scan root. Without a matching locked version, the declared range is resolved against registry metadata. Checks cover direct dependencies, not a full transitive dependency or vulnerability audit.

Dependency checks return `packages`, `summary`, `hasDeprecated`, `hasErrors`, `interrupted`, and `nodeVersionSummary`. Project checks also return `projects[]`, each with `projectPath` and its own results. Deep scans retain distinct versions and dependency types across projects; the aggregate counts package occurrences across manifests. Compatibility checks add `targetNodeVersion`. `node --json` returns the runtime's Node EOL status, based on the bundled release schedule.

For example, a dependency result includes:

```json
{
  "name": "request",
  "version": "2.88.2",
  "deprecated": "request has been deprecated, see https://github.com/request/request/issues/3142",
  "minimumUpgradeVersion": null,
  "dependencyType": "production"
}
```

`replacementHint`, when present, is extracted from the deprecation message and requires verification. `minimumUpgradeVersion` may be a breaking or prerelease version. `nodeVersionSummary` reports minimum versions; inspect each dependency's `nodeRequirement` for its full supported range. For historical compatibility, `hasDeprecated` also includes Node incompatibilities; use `summary.deprecated` and `summary.nodeIncompatible` to distinguish them.

Exit status:

| Code | Meaning |
|------|---------|
| `0` | Check completed; findings alone do not fail the command. |
| `1` | Retrieval or operational error, or a finding with `--failfast` on `current`/`global`. |

Per-package errors remain in `packages[].error` and contribute to `summary.errors`. Operational failures such as missing or malformed manifests return `{ "error": "..." }`. Command-line usage errors and help continue to use the standard CLI output. `--failfast` stops at the first deprecated or Node-incompatible dependency and still writes the JSON result.

## Node.js Version Compatibility

The tool automatically analyzes Node.js version requirements across all dependencies and provides helpful information.

### Default Output

By default, you get a concise summary showing the recommended engines.node value:

```
Node Version Summary:
Minimum engines.node: >=20.0.0

Recommendation: Update package.json engines.node to ">=20.0.0"
   Current: >=18.12
```

### Detailed Output (--verbose)

Use the `--verbose` flag for detailed information:

```bash
ndc current --verbose
```

```
Node Version Summary (detailed):
Minimum Node version (production): 20.0.0
  Determined by: eslint@9.35.0
Minimum Node version (development): 20.17.0
  Determined by: typescript@5.7.2
Current Node version: v25.4.0
Project engines.node: >=18.12

Production dependencies require Node >=20.0.0, but package.json allows >=18.12
   Consider updating engines.node to ">=20.0.0"
```

### Compatible Version Suggestions

When a dependency requires a newer Node.js version than you're currently running, the tool suggests a compatible alternative version:

```
WARN  eslint@9.35.0: 2024-10-05T18:45:12.345Z
Required node: ^18.18.0 || ^20.9.0 || >=21.1.0
Compatible version for current Node: 8.57.1
```

## Usage

```bash
Usage: ndc <command> [options]

Options:
  -V, --version                    output the version number
  -h, --help                       display help for command

Commands:
  current [options]                check the packages of the current project
  global [options]                 check global packages, default: npm
  package [options] <packageName>  check for specified package
  compat [options] [packageName]   check Node.js version compatibility for project or package
  node                             check if used node version is deprecated (reached End Of Life)
  config [options]                 inspect and modify the config
  help [command]                   display help for command
```

For `current`:

```bash
Options:
  --registry <value>        specify registry URL, default: https://registry.npmjs.org/
  --ignore <value>          ignore specific packages, example: request,tslint
  --failfast                exit the program if it has been deprecated
  --deep                    deep inspection for monorepo projects
  --verbose                 show detailed Node version compatibility information
```

For `global`:

```bash
Options:
  -m, --manager <value>      check specified package manager (choices: "npm", "yarn", "pnpm")
  --registry <value>        specify registry URL, default: https://registry.npmjs.org/
  --ignore <value>          ignore specific packages, example: request,tslint
  --failfast                exit the program if it has been deprecated
```

For `package`:

```bash
Options:
  -r, --range <value>       check specified versions
  --registry <value>        specify registry URL, default: https://registry.npmjs.org/
```

For `compat`:

```bash
Usage: ndc compat [packageName] [options]

check Node.js version compatibility for project or package

Options:
  --node <version>          target Node.js version (e.g. "18", "20.11.0"), default: current Node version
  --deep                    deep inspection for monorepo projects (project mode only)
  --ignore <value>          ignore specific packages, example: request,tslint
  --registry <value>        specify registry URL, default: https://registry.npmjs.org/
```

### Compat Examples

Check current project against the current Node version:

```bash
ndc compat
```

Check current project against a target Node version:

```bash
ndc compat --node 18
```

Check a specific package against a target Node version:

```bash
ndc compat esbuild --node 18
```

Deep check monorepo projects:

```bash
ndc compat --node 20 --deep
```

You can also save options to global configuration:

```bash
Usage: ndc config [options]

inspect and modify the config

Options:
  -g, --get <path>          get value from option
  -s, --set <path> <value>  set option value
  -d, --delete <path>       delete option from config
  -l, --list                list all options
```

## MCP Server

`npm-deprecated-check` can also run as an MCP (Model Context Protocol) Server. CLI and MCP share the same checking services. Existing tool names remain available; workflow guidance lives in the skill rather than `_guidance` fields in tool responses.

### Start the MCP Server

```bash
npx -y npm-deprecated-check --mcp
```

### Client Configuration

**Claude Desktop / OpenCode (recommended: global install):**

```json
{
  "mcpServers": {
    "npm-deprecated-check": {
      "command": "npm-deprecated-check",
      "args": ["--mcp"]
    }
  }
}
```

> Install globally first: `npm install -g npm-deprecated-check`

**Claude Desktop / OpenCode (npx):**

```json
{
  "mcpServers": {
    "npm-deprecated-check": {
      "command": "npx",
      "args": ["-y", "npm-deprecated-check", "--mcp"]
    }
  }
}
```

### Available Tools

| Tool | Description |
|------|-------------|
| `check_package` | Check if a specific npm package is deprecated |
| `check_current_project` | Check all dependencies of the current project |
| `check_global` | Check globally installed packages |
| `check_node` | Check if the current Node.js version has reached EOL |
| `check_compat` | Check Node.js version compatibility for a project or package |

All tools return structured JSON data. The AI agent can use this data to provide recommendations, suggest alternatives, or generate reports.

### Tool Parameters

**check_package:**
- `packageName` (required) — npm package name
- `range` (optional) — version range, e.g. `"^1.0.0"`
- `registry` (optional) — custom npm registry URL

**check_current_project:**
- `projectPath` (optional) — absolute project root directory; defaults to the server working directory
- `ignore` (optional) — comma-separated package names to ignore
- `deep` (optional) — deep inspection for monorepo projects
- `registry` (optional) — custom npm registry URL

**check_global:**
- `manager` (optional) — package manager: `"npm"`, `"yarn"`, or `"pnpm"` (default: `"npm"`)
- `ignore` (optional) — comma-separated package names to ignore
- `registry` (optional) — custom npm registry URL

**check_node:** No parameters.

**check_compat:**
- `packageName` (optional) — npm package name. If not provided, checks the current project
- `nodeVersion` (optional) — target Node.js version (e.g. `"18"`, `"20.11.0"`). Defaults to current Node version
- `projectPath` (optional) — absolute path to project root (only used when `packageName` is not provided)
- `deep` (optional) — deep inspection for monorepo projects
- `ignore` (optional) — comma-separated package names to ignore
- `registry` (optional) — custom npm registry URL

## Credits

`npm-deprecated-check` is inspired by [`check-is-deprecated`](https://github.com/awesome-cli/check-is-deprecated).
