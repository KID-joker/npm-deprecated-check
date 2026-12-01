import type { GlobalOption } from '../types'
import { renderCheckResult } from '../render'
import { checkGlobalPackages } from '../service'
import { reportError, setCheckExitCode, writeJson } from './output'

export default async function checkGlobal(options: GlobalOption) {
  try {
    const result = await checkGlobalPackages(options, { silent: options.json })
    if (options.json)
      writeJson(result)
    else
      renderCheckResult(result)
    setCheckExitCode(result, options.failfast)
    return result
  }
  catch (cause) {
    reportError(cause, options.json)
  }
}
