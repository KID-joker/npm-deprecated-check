import type { VersionOrRange } from '../types'
import { existsSync, readFileSync } from 'node:fs'
import { formatDependencies } from '../utils/format'

export function getDependenciesOfPackageJson(packageJsonPath: string): { dependencies: Record<string, VersionOrRange>, devDependencies: Record<string, VersionOrRange>, projectEnginesNode?: string } {
  if (!existsSync(packageJsonPath))
    throw new Error(`No package.json found at: ${packageJsonPath}`)

  const packageJsonContent = readFileSync(packageJsonPath, 'utf-8')
  const { dependencies, devDependencies, engines } = JSON.parse(packageJsonContent)

  return {
    dependencies: formatDependencies(dependencies),
    devDependencies: formatDependencies(devDependencies),
    projectEnginesNode: engines?.node,
  }
}
