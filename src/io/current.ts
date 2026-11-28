import type { CurrentOption } from '../types'
import { renderCheckResult } from '../render'
import { checkProject } from '../service'
import { log } from '../utils/console'
import { reportError, setCheckExitCode, writeJson } from './output'

export default async function checkCurrent(options: CurrentOption) {
  try {
    const result = await checkProject(options, { silent: options.json })
    if (options.json) {
      writeJson(result)
    }
    else {
      for (const project of result.projects) {
        if (options.deep)
          log(`> ${project.projectPath}`)
        renderCheckResult(project, { verbose: options.verbose })
        log()
      }
    }
    setCheckExitCode(result, options.failfast)
    return result
  }
  catch (cause) {
    reportError(cause, options.json)
  }
}
