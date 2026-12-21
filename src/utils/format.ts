import type { VersionOrRange } from '../types'

export function formatDependencies(dependencies: Record<string, string> = {}): Record<string, VersionOrRange> {
  const newDependencies: Record<string, VersionOrRange> = {}
  for (const [packageName, specifier] of Object.entries(dependencies)) {
    const alias = parseNpmAlias(specifier)
    newDependencies[packageName] = alias || { range: specifier }
  }
  return newDependencies
}

export function parseNpmAlias(specifier: string): VersionOrRange | null {
  if (!specifier.startsWith('npm:'))
    return null

  const target = specifier.slice(4)
  const slash = target.indexOf('/')
  const versionSeparator = target.indexOf('@', target.startsWith('@') ? slash + 1 : 0)
  if (versionSeparator < 1)
    return { name: target, range: '*' }

  return {
    name: target.slice(0, versionSeparator),
    range: target.slice(versionSeparator + 1),
  }
}
