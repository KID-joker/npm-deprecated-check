import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const exec = promisify(execFile)
const cli = fileURLToPath(new URL('../bin/ndc.mjs', import.meta.url))
const registry = 'https://registry.example.test/'
// Exercise the built CLI and real stdio protocol without network or global installs.
const preload = `data:text/javascript;base64,${Buffer.from(`
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const originalExec = childProcess.execSync;
childProcess.execSync = (command, options) => {
  if (/^(which|where) (npm|pnpm|yarn)$/.test(command))
    return '/mock/bin/' + command.split(' ')[1] + '\\n';
  if (/config get registry/.test(command)) return '${registry}';
  if (/pnpm.*list -g/.test(command))
    return JSON.stringify([{ dependencies: { 'sample-dep': { version: '1.0.0' } } }]);
  if (/yarn.*global list/.test(command)) return '"sample-dep@1.0.0"';
  if (/npm.*ls -g/.test(command))
    return JSON.stringify({ dependencies: { 'sample-dep': { version: '1.0.0' } } });
  return originalExec(command, options);
};
syncBuiltinESMExports();
globalThis.fetch = async (input) => {
  const url = new URL(input);
  if (url.hostname !== 'registry.example.test') throw new Error('Unexpected network request: ' + input);
  const name = decodeURIComponent(url.pathname.slice(1));
  if (name === 'missing-dep') return Response.json({ error: 'Not found' }, { status: 404 });
  return Response.json({
    name,
    'dist-tags': { latest: '2.0.0' },
    time: { '1.0.0': '2024-01-01', '2.0.0': '2025-01-01' },
    versions: {
      '1.0.0': { name, version: '1.0.0', deprecated: 'Use successor-dep instead', engines: { node: '>=20' } },
      '2.0.0': { name, version: '2.0.0', engines: { node: '>=22' } },
    },
  });
};
`).toString('base64')}`

async function run(args, options = {}) {
  let output
  try {
    output = await exec(process.execPath, ['--import', preload, cli, ...args], { ...options, timeout: 15000 })
    output.code = 0
  }
  catch (error) {
    if (typeof error.code !== 'number')
      throw error
    output = error
  }
  return { ...output, data: JSON.parse(output.stdout) }
}

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ndc-json-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function manifest(dir, content) {
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', ...content }))
}

async function connect(t, cwd) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', preload, cli, '--mcp'],
    cwd,
    stderr: 'pipe',
  })
  const client = new Client({ name: 'ndc-test', version: '1.0.0' })
  await client.connect(transport)
  t.after(() => client.close())
  return client
}

async function call(client, name, args = {}) {
  const response = await client.callTool({ name, arguments: args })
  return JSON.parse(response.content[0].text)
}

test('package JSON is clean and retains version, replacement and Node data', async () => {
  const { code, stderr, data } = await run(['package', 'sample-dep', '-r', '1.0.0', '--registry', registry, '--json'])
  assert.equal(code, 0)
  assert.equal(stderr, '')
  assert.equal(data.summary.deprecated, 1)
  assert.equal(data.packages[0].version, '1.0.0')
  assert.equal(data.packages[0].replacementHint, 'successor-dep')
  assert.equal(data.packages[0].minimumUpgradeVersion, '2.0.0')
  assert.equal(data.packages[0].nodeRequirement, '>=20')
  assert.equal(data._guidance, undefined)
})

test('project path selects its lockfile instead of the CLI working directory', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, { dependencies: { 'sample-dep': '*' }, engines: { node: '>=20' } })
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3,
    packages: { 'node_modules/sample-dep': { version: '1.0.0' } },
  }))
  const result = await run(['current', '--project-path', dir, '--registry', registry, '--json'])
  assert.equal(result.code, 0)
  assert.equal(result.stderr, '')
  assert.equal(result.data.packages[0].version, '1.0.0')
  assert.equal(result.data.projects[0].projectPath, dir)
  assert.equal(result.data.projects[0].nodeVersionSummary.projectEnginesNode, '>=20')
  const failed = await run(['current', '--project-path', dir, '--registry', registry, '--json', '--failfast'])
  assert.equal(failed.code, 1)
  assert.equal(failed.data.interrupted, true)
})

test('npm aliases use the target package and preserve the locked version', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, { devDependencies: { 'aliased-dep': 'npm:sample-dep@^1.0.0' } })
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3,
    packages: { 'node_modules/aliased-dep': { version: '1.0.0' } },
  }))
  const result = await run(['current', '--project-path', dir, '--registry', registry, '--json'])
  assert.equal(result.code, 0)
  assert.equal(result.stderr, '')
  assert.equal(result.data.summary.errors, 0)
  assert.equal(result.data.packages[0].name, 'sample-dep')
  assert.equal(result.data.packages[0].version, '1.0.0')
  assert.equal(result.data.packages[0].dependencyType, 'development')
})

test('deep JSON keeps different workspace resolutions and aggregates results once', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, {})
  for (const [name, version] of [['a', '1.0.0'], ['b', '2.0.0']]) {
    const workspace = path.join(dir, 'packages', name)
    await manifest(workspace, { dependencies: { 'sample-dep': '*' } })
    await writeFile(path.join(workspace, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 1,
      dependencies: { 'sample-dep': { version } },
    }))
  }
  const args = ['current', '--project-path', dir, '--deep', '--registry', registry, '--json']
  const { code, stderr, data } = await run(args)
  assert.equal(code, 0)
  assert.equal(stderr, '')
  assert.equal(data.projects.length, 3)
  assert.equal(data.summary.total, 2)
  assert.equal(data.summary.deprecated, 1)
  assert.deepEqual(data.packages.map(pkg => pkg.version).sort(), ['1.0.0', '2.0.0'])
  assert.ok(data.packages.every(pkg => pkg.projectPath))
  const ignored = await run([...args, '--ignore', 'other-dep, sample-dep'])
  assert.equal(ignored.data.summary.total, 0)
  const stopped = await run([...args, '--failfast'])
  assert.equal(stopped.code, 1)
  assert.equal(stopped.data.summary.total, 1)
})

test('pnpm workspace importers resolve from the shared root lockfile', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, {})
  await manifest(path.join(dir, 'packages', 'a'), { dependencies: { 'sample-dep': '*' } })
  await manifest(path.join(dir, 'packages', 'b'), { devDependencies: { 'sample-dep': '*' } })
  await writeFile(path.join(dir, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'
importers:
  .: {}
  packages/a:
    dependencies:
      sample-dep:
        specifier: '*'
        version: 1.0.0(peer-dep@1.0.0)
  packages/b:
    devDependencies:
      sample-dep:
        specifier: '*'
        version: 2.0.0
packages: {}
snapshots: {}
`)
  const { code, data } = await run(['current', '--deep', '--project-path', dir, '--json', '--registry', registry])
  assert.equal(code, 0)
  assert.deepEqual(data.packages.map(pkg => [pkg.version, pkg.dependencyType]).sort(), [
    ['1.0.0', 'production'],
    ['2.0.0', 'development'],
  ])
})

test('npm workspaces use nested resolutions before hoisted root dependencies', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, {})
  for (const name of ['a', 'b'])
    await manifest(path.join(dir, 'packages', name), { dependencies: { 'sample-dep': '*' } })
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3,
    packages: {
      'node_modules/sample-dep': { version: '2.0.0' },
      'packages/a/node_modules/sample-dep': { version: '1.0.0' },
    },
  }))
  const { code, data } = await run(['current', '--deep', '--project-path', dir, '--json', '--registry', registry])
  assert.equal(code, 0)
  assert.deepEqual(data.packages.map(pkg => pkg.version).sort(), ['1.0.0', '2.0.0'])
})

test('yarn combined selectors use the locked version', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, { dependencies: { 'sample-dep': '*' } })
  await writeFile(path.join(dir, 'yarn.lock'), `# yarn lockfile v1

sample-dep@*, sample-dep@^1.0.0:
  version "1.0.0"
`)
  const { code, data } = await run(['current', '--project-path', dir, '--json', '--registry', registry])
  assert.equal(code, 0)
  assert.equal(data.packages[0].version, '1.0.0')
})

test('Yarn Berry resolves npm selectors and scoped packages from the lockfile', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, { dependencies: { 'sample-dep': '*', '@scope/sample-dep': '^1.0.0' } })
  await writeFile(path.join(dir, 'yarn.lock'), `__metadata:
  version: 8

"sample-dep@npm:*, sample-dep@npm:^1.0.0":
  version: 1.0.0
  resolution: "sample-dep@npm:1.0.0"

"@scope/sample-dep@npm:^1.0.0":
  version: 1.0.0
  resolution: "@scope/sample-dep@npm:1.0.0"
`)
  const { code, data } = await run(['current', '--project-path', dir, '--json', '--registry', registry])
  assert.equal(code, 0)
  assert.equal(data.summary.total, 2)
  assert.equal(data.summary.deprecated, 2)
  assert.ok(data.packages.every(pkg => pkg.version === '1.0.0'))
})

test('compat JSON distinguishes incompatibility from failed retrieval', async () => {
  const incompatible = await run(['compat', 'sample-dep', '--node', '18', '--json', '--registry', registry])
  assert.equal(incompatible.code, 0)
  assert.equal(incompatible.data.targetNodeVersion, '18')
  assert.equal(incompatible.data.summary.nodeIncompatible, 1)
  const missing = await run(['compat', 'missing-dep', '--json', '--registry', registry])
  assert.equal(missing.code, 1)
  assert.equal(missing.data.summary.errors, 1)
  const invalid = await run(['compat', '--node', 'invalid', '--json'])
  assert.equal(invalid.code, 1)
  assert.match(invalid.data.error, /Invalid Node version/)
})

test('project compatibility JSON uses target Node and project lockfile', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, { dependencies: { 'sample-dep': '1.0.0' } })
  const { code, data } = await run(['compat', '--project-path', dir, '--node', '18', '--json', '--registry', registry])
  assert.equal(code, 0)
  assert.equal(data.summary.nodeIncompatible, 1)
  assert.equal(data.projects[0].packages[0].requiredNode, '>=20')
})

test('missing and malformed project manifests produce one JSON error and exit 1', async (t) => {
  const dir = await fixture(t)
  const args = ['current', '--project-path', dir, '--json']
  const missing = await run(args)
  assert.equal(missing.code, 1)
  assert.equal(missing.stderr, '')
  assert.match(missing.data.error, /No package.json/)
  await writeFile(path.join(dir, 'package.json'), '{')
  const malformed = await run(args)
  assert.equal(malformed.code, 1)
  assert.equal(typeof malformed.data.error, 'string')
})

test('all global package managers return JSON without changing global installations', async () => {
  for (const manager of ['npm', 'pnpm', 'yarn']) {
    const { code, stderr, data } = await run(['global', '--manager', manager, '--json', '--registry', registry])
    assert.equal(code, 0)
    assert.equal(stderr, '')
    assert.equal(data.packages[0].version, '1.0.0')
    assert.equal(data.summary.deprecated, 1)
  }
})

test('Node status JSON returns structured EOL data', async () => {
  const { code, stderr, data } = await run(['node', '--json'])
  assert.equal(code, 0)
  assert.equal(stderr, '')
  assert.equal(data.version, process.versions.node)
  assert.equal(typeof data.eol, 'boolean')
})

test('human output retains deprecation, compatibility, and deep project reports', async (t) => {
  const dir = await fixture(t)
  await manifest(path.join(dir, 'nested'), { dependencies: { 'sample-dep': '1.0.0' } })
  const current = await exec(process.execPath, ['--import', preload, cli, 'current', '--deep', '--project-path', dir, '--registry', registry])
  assert.match(current.stdout, /Deprecated:/)
  assert.ok(current.stdout.includes(path.join(dir, 'nested')))
  const compat = await exec(process.execPath, ['--import', preload, cli, 'compat', 'sample-dep', '--node', '18', '--registry', registry])
  assert.match(compat.stdout, /Required node:/)
  const pkg = await exec(process.execPath, ['--import', preload, cli, 'package', 'sample-dep', '-r', '1.0.0', '--registry', registry])
  assert.match(pkg.stdout, /Minimum upgrade version:/)
})

test('MCP retains five tools and shares CLI project/package/compat/global results', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, { dependencies: { 'sample-dep': '1.0.0', 'missing-dep': '*' } })
  const client = await connect(t, path.dirname(dir))
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['check_compat', 'check_current_project', 'check_global', 'check_node', 'check_package'])
  const args = ['current', '--project-path', dir, '--json', '--registry', registry]
  const cliResult = await run(args)
  assert.deepEqual(await call(client, 'check_current_project', { projectPath: dir, registry }), cliResult.data)
  const pkg = await call(client, 'check_package', { packageName: 'sample-dep', range: '1.0.0', registry })
  assert.equal(pkg.version, '1.0.0')
  assert.equal(pkg._guidance, undefined)
  const compat = await call(client, 'check_compat', { projectPath: dir, nodeVersion: '18', registry })
  assert.equal(compat.summary.incompatible, 1)
  assert.equal(compat.summary.errors, 1)
  assert.equal(compat.packages.find(pkg => pkg.name === 'missing-dep').compatible, null)
  const global = await call(client, 'check_global', { manager: 'npm', registry })
  assert.equal(global.summary.deprecated, 1)
  const status = await call(client, 'check_node')
  assert.equal(status.version, process.versions.node)
  const badPath = await call(client, 'check_current_project', { projectPath: 'relative', registry })
  assert.match(badPath.error, /absolute path/)
  const badName = await call(client, 'check_package', { packageName: '../bad', registry })
  assert.match(badName.error, /invalid/i)
  const badRegistry = await call(client, 'check_package', { packageName: 'sample-dep', registry: 'file:///tmp' })
  assert.match(badRegistry.error, /http or https/)
})

test('MCP enforces its package limit across all workspaces before fetching', async (t) => {
  const dir = await fixture(t)
  await manifest(dir, {})
  for (const name of ['a', 'b']) {
    const dependencies = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`dep-${name}-${index}`, '*']))
    await manifest(path.join(dir, name), { dependencies })
  }
  const client = await connect(t, dir)
  const data = await call(client, 'check_current_project', { projectPath: dir, deep: true, registry })
  assert.match(data.error, /Too many packages/)
})
