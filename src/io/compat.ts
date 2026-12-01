import type { CompatOption } from '../types'
import { renderCompatResult } from '../render'
import { checkCompatibility } from '../service'
import { log } from '../utils/console'
import { reportError, setCheckExitCode, writeJson } from './output'

export default async function checkCompat(options: CompatOption) {
  try {
    const result = await checkCompatibility(options, { silent: options.json })
    if (options.json) {
      writeJson(result)
    }
    else if (options.packageName) {
      renderCompatResult(result, { targetNodeVersion: result.targetNodeVersion, packageName: options.packageName })
    }
    else {
      for (const project of result.projects || []) {
        if (options.deep)
          log(`> ${project.projectPath}`)
        renderCompatResult(project, { targetNodeVersion: result.targetNodeVersion })
        log()
      }
    }
    setCheckExitCode(result)
    return result
  }
  catch (cause) {
    reportError(cause, options.json)
  }
}
