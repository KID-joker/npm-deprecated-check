import { isAbsolute } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { version } from '../package.json'
import { getNodeStatus } from './io/node'
import { errorResult, sanitizeError, SECURITY, validatePackageName, validateRegistry, withTimeout } from './security'
import { checkCompatibility, checkGlobalPackages, checkPackage, checkProject, toCompatibilityResult } from './service'

const settings = {
  silent: true,
  maxPackages: SECURITY.MAX_PACKAGES_PER_CHECK,
  maxDepth: SECURITY.MAX_RECURSION_DEPTH,
}

function registryOption(registry?: string) {
  const result = validateRegistry(registry || '')
  if (result instanceof Error)
    throw result
  return result
}

function packageOption(name: string) {
  const result = validatePackageName(name)
  if (result instanceof Error)
    throw result
  return result
}

function projectOption(path?: string) {
  if (path && !isAbsolute(path))
    throw new Error('projectPath must be an absolute path')
  return path
}

async function respond(action: () => unknown | Promise<unknown>) {
  try {
    const result = await withTimeout(Promise.resolve().then(action), SECURITY.FETCH_TIMEOUT_MS)
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  }
  catch (cause) {
    return errorResult(sanitizeError(cause))
  }
}

export async function startServer() {
  const server = new McpServer({ name: 'npm-deprecated-check', version })

  server.tool(
    'check_package',
    'Check if a specific npm package is deprecated. Returns deprecation info, minimum upgrade version, and Node.js compatibility.',
    {
      packageName: z.string().describe('npm package name'),
      range: z.string().optional().describe('Version range, e.g. "^1.0.0"'),
      registry: z.string().optional().describe('Custom npm registry URL'),
    },
    async ({ packageName, range, registry }) => respond(async () => {
      const result = await checkPackage({ packageName: packageOption(packageName), range, registry: registryOption(registry) }, settings)
      const pkg = result.packages[0]
      return pkg.error ? { error: sanitizeError(pkg.error) } : pkg
    }),
  )

  server.tool(
    'check_current_project',
    'Check all dependencies of a project for deprecation, upgrade versions, and Node.js compatibility.',
    {
      projectPath: z.string().optional().describe('Absolute project root directory. Defaults to the server working directory.'),
      ignore: z.string().optional().describe('Comma-separated package names to ignore'),
      deep: z.boolean().optional().describe('Deep inspection for monorepo projects'),
      registry: z.string().optional().describe('Custom npm registry URL'),
    },
    async ({ projectPath, registry, ...options }) => respond(() => checkProject({
      ...options,
      projectPath: projectOption(projectPath),
      registry: registryOption(registry),
    }, settings)),
  )

  server.tool(
    'check_global',
    'Check globally installed packages for deprecation.',
    {
      manager: z.enum(['npm', 'yarn', 'pnpm']).optional().describe('Package manager (default: npm)'),
      ignore: z.string().optional().describe('Comma-separated package names to ignore'),
      registry: z.string().optional().describe('Custom npm registry URL'),
    },
    async ({ registry, ...options }) => respond(() => checkGlobalPackages({ ...options, registry: registryOption(registry) }, settings)),
  )

  server.tool(
    'check_node',
    'Check if the current Node.js version has reached End of Life.',
    {},
    async () => respond(() => getNodeStatus()),
  )

  server.tool(
    'check_compat',
    'Check Node.js version compatibility for a project or package based on engines.node.',
    {
      packageName: z.string().optional().describe('npm package name. If omitted, checks the project.'),
      nodeVersion: z.string().optional().describe('Target Node.js version. Defaults to the current Node version.'),
      projectPath: z.string().optional().describe('Absolute project root directory (project mode only)'),
      deep: z.boolean().optional().describe('Deep inspection for monorepo projects'),
      ignore: z.string().optional().describe('Comma-separated package names to ignore'),
      registry: z.string().optional().describe('Custom npm registry URL'),
    },
    async ({ packageName, nodeVersion, projectPath, registry, ...options }) => respond(async () => {
      const result = await checkCompatibility({
        ...options,
        packageName: packageName ? packageOption(packageName) : undefined,
        node: nodeVersion,
        projectPath: projectOption(projectPath),
        registry: registryOption(registry),
      }, settings)
      if (packageName && result.packages[0]?.error)
        return { error: sanitizeError(result.packages[0].error) }
      return toCompatibilityResult(result)
    }),
  )

  await server.connect(new StdioServerTransport())
}
