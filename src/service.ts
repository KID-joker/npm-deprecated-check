import type { CheckResult, CompatOption, CurrentOption, GlobalOption, PackageOption, ProjectCheckResult, ProjectResult, VersionOrRange } from './types'
import { existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { coerce } from 'semver'
import { checkDependencies, summarizePackages } from './check'
import { isGitPackage, isLocalPackage, isURLPackage } from './filter'
import { getDependenciesOfLockfile } from './packages/lockfiles'
import { getDependenciesOfPackageJson } from './packages/package_json'
import { execCommand, resolveCommand } from './utils/exec'
import { findPackageJsonDirs } from './utils/fs'

export interface ServiceOptions {
  silent?: boolean
  maxPackages?: number
  maxDepth?: number
}

function parseIgnore(ignore?: string) {
  return new Set(ignore?.split(',').map(name => name.trim()).filter(Boolean))
}

function enforcePackageLimit(count: number, max?: number) {
  if (max !== undefined && count > max)
    throw new Error(`Too many packages to check (max ${max})`)
}

export function checkPackage(options: PackageOption, settings: ServiceOptions = {}) {
  return checkDependencies(
    { [options.packageName]: { range: options.range } },
    { registry: options.registry, failfast: false },
    { silent: settings.silent },
  )
}

export async function checkProject(options: CurrentOption = {}, settings: ServiceOptions = {}, targetNodeVersion?: string): Promise<ProjectResult> {
  const projectPath = resolve(options.projectPath || process.cwd())
  if (!existsSync(projectPath) || !statSync(projectPath).isDirectory())
    throw new Error(`Project path is not a directory: ${projectPath}`)

  const paths = options.deep
    ? findPackageJsonDirs(projectPath, [], settings.maxDepth)
    : [projectPath]
  if (paths.length === 0)
    throw new Error(`No package.json found in: ${projectPath}`)

  const ignores = parseIgnore(options.ignore)
  // Collect inputs before fetching so the MCP package limit applies to the entire scan.
  const inputs = []
  let total = 0
  for (const pkgPath of paths) {
    const manifest = getDependenciesOfPackageJson(join(pkgPath, 'package.json'))
    const dependencies: Record<string, VersionOrRange> = {}
    const dependencyTypes: Record<string, 'production' | 'development'> = {}
    for (const [type, entries] of [
      ['development', manifest.devDependencies],
      ['production', manifest.dependencies],
    ] as const) {
      for (const [name, info] of Object.entries(entries)) {
        const range = info.range || ''
        if (ignores.has(name) || isLocalPackage(range) || isURLPackage(range) || isGitPackage(range))
          continue
        dependencies[name] = info
        dependencyTypes[name] = type
      }
    }
    Object.assign(dependencies, await getDependenciesOfLockfile(dependencies, pkgPath, projectPath))
    total += Object.keys(dependencies).length
    enforcePackageLimit(total, settings.maxPackages)
    inputs.push({ projectPath: pkgPath, dependencies, dependencyTypes, projectEnginesNode: manifest.projectEnginesNode })
  }

  const projects: ProjectCheckResult[] = []
  for (const input of inputs) {
    const result = await checkDependencies(input.dependencies, options, {
      dependencyTypes: input.dependencyTypes,
      projectEnginesNode: input.projectEnginesNode,
      targetNodeVersion,
      silent: settings.silent,
    })
    projects.push({ projectPath: input.projectPath, ...result })
    if (options.failfast && result.hasDeprecated)
      break
  }

  const packages = projects.flatMap(project => project.packages.map(pkg => options.deep ? { ...pkg, projectPath: project.projectPath } : pkg))
  return {
    ...summarizePackages(packages, projects.length === 1 ? projects[0].nodeVersionSummary?.projectEnginesNode : undefined, projects.some(project => project.interrupted)),
    projects,
  }
}

export async function checkGlobalPackages(options: GlobalOption = {}, settings: ServiceOptions = {}) {
  const manager = options.manager || 'npm'
  if (!['npm', 'yarn', 'pnpm'].includes(manager))
    throw new Error(`Unsupported package manager: ${manager}`)
  const command = resolveCommand(manager)
  if (!command)
    throw new Error(`Could not find "${manager}" command. Please ensure it is installed and available in your PATH.`)

  let dependencies: Record<string, { version: string }> = {}
  if (manager === 'pnpm') {
    const result = JSON.parse(execCommand(`"${command}" list -g --depth=0 --json`))
    dependencies = Object.assign({}, ...result.map((entry: { dependencies?: object }) => entry.dependencies))
  }
  else if (manager === 'yarn') {
    const result = execCommand(`"${command}" global list --depth=0`)
    const pattern = /"((?:@[a-z][a-z0-9-_.]*\/)?[a-z][a-z0-9-_.]*)@(\d+\.\d+\.\d+(?:-[a-z0-9-]+(?:\.[a-z0-9-]+)*)?)"/g
    for (const match of result.matchAll(pattern))
      dependencies[match[1]] = { version: match[2] }
  }
  else {
    dependencies = JSON.parse(execCommand(`"${command}" ls -g --depth=0 --json`)).dependencies || {}
  }

  const ignores = parseIgnore(options.ignore)
  const filtered = Object.fromEntries(Object.entries(dependencies).filter(([name, info]) => !ignores.has(name) && !isLocalPackage(info.version)))
  enforcePackageLimit(Object.keys(filtered).length, settings.maxPackages)
  return checkDependencies(filtered, options, { silent: settings.silent })
}

export async function checkCompatibility(options: CompatOption, settings: ServiceOptions = {}): Promise<CheckResult & { targetNodeVersion: string, projects?: ProjectCheckResult[] }> {
  const targetNodeVersion = options.node || process.version
  if (!coerce(targetNodeVersion))
    throw new Error(`Invalid Node version: "${targetNodeVersion}"`)
  const config = { ...options, failfast: false }
  const result = options.packageName
    ? await checkDependencies({ [options.packageName]: {} }, config, { targetNodeVersion, silent: settings.silent })
    : await checkProject(config, settings, targetNodeVersion)
  return { ...result, targetNodeVersion }
}

// Preserve the compatibility tool's public response while sharing all checking logic.
export function toCompatibilityResult(result: CheckResult & { targetNodeVersion: string }) {
  return {
    targetNodeVersion: result.targetNodeVersion,
    packages: result.packages.map(pkg => ({
      name: pkg.name,
      version: pkg.version,
      dependencyType: pkg.dependencyType || null,
      projectPath: pkg.projectPath,
      compatible: pkg.error ? null : !pkg.requiredNode,
      nodeRequirement: pkg.nodeRequirement || null,
      compatibleVersion: pkg.compatibleVersion || null,
      ...(pkg.error ? { error: pkg.error } : {}),
    })),
    summary: {
      total: result.summary.total,
      incompatible: result.summary.nodeIncompatible,
      errors: result.summary.errors,
    },
  }
}
