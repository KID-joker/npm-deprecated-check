import type { VersionOrRange } from '../types'
import fs from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { readWantedLockfile } from '@pnpm/lockfile-file'
import { parseSyml } from '@yarnpkg/parsers'
import { parseNpmAlias } from '../utils/format'

export async function getDependenciesOfLockfile(packages: Record<string, VersionOrRange>, projectPath = process.cwd(), rootPath = projectPath): Promise<Record<string, VersionOrRange>> {
  let directory = resolve(projectPath)
  const root = resolve(rootPath)
  let locks: string[] = []
  while (true) {
    locks = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']
      .map(name => join(directory, name))
      .filter(path => fs.existsSync(path))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
    if (locks.length || directory === root || dirname(directory) === directory)
      break
    directory = dirname(directory)
  }
  if (!locks.length)
    return {}

  const lockPath = locks[0]
  const result: Record<string, VersionOrRange> = {}
  if (lockPath.endsWith('package-lock.json')) {
    const content = JSON.parse(fs.readFileSync(lockPath, 'utf-8'))
    for (const name of Object.keys(packages)) {
      let version: string | undefined
      if (content.lockfileVersion > 1) {
        let packageDir = resolve(projectPath)
        while (true) {
          const prefix = relative(directory, packageDir).split('\\').join('/')
          const key = `${prefix ? `${prefix}/` : ''}node_modules/${name}`
          version = content.packages?.[key]?.version
          if (version || packageDir === directory)
            break
          packageDir = dirname(packageDir)
        }
      }
      else {
        version = content.dependencies?.[name]?.version
      }
      if (version)
        result[name] = { ...packages[name], version }
    }
  }
  else if (lockPath.endsWith('yarn.lock')) {
    const content = parseSyml(fs.readFileSync(lockPath, 'utf-8'))
    for (const [name, info] of Object.entries(packages)) {
      const selectors = new Set([`${name}@${info.range}`, `${name}@npm:${info.range}`])
      if (info.name)
        selectors.add(`${name}@npm:${info.name}@${info.range}`)
      const key = Object.keys(content).find(key => key.split(/,\s*/).some(selector => selectors.has(selector)))
      const version = key && content[key]?.version
      if (typeof version === 'string')
        result[name] = { ...info, version }
    }
  }
  else {
    const content = await readWantedLockfile(directory, { ignoreIncompatible: false })
    const importerId = relative(directory, projectPath).split('\\').join('/') || '.'
    const importer = content?.importers?.[importerId as keyof typeof content.importers]
    for (const [name, info] of Object.entries(packages)) {
      const reference = importer?.dependencies?.[name] || importer?.devDependencies?.[name]
      // Peer contexts follow the resolved version in pnpm lockfiles.
      const resolved = reference?.split('(')[0]
      const alias = resolved ? parseNpmAlias(resolved) : null
      const version = alias?.range || (info.name && resolved?.startsWith(`${info.name}@`)
        ? resolved.slice(info.name.length + 1)
        : resolved)
      if (version && /^\d+\.\d+\.\d+/.test(version))
        result[name] = { ...info, version }
    }
  }
  return result
}
