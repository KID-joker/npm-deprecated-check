import type { PackageOption } from '../types'
import { renderCheckResult } from '../render'
import { checkPackage } from '../service'
import { reportError, setCheckExitCode, writeJson } from './output'

export default async function checkSpecified(options: PackageOption) {
  try {
    const result = await checkPackage(options, { silent: options.json })
    if (options.json)
      writeJson(result)
    else
      renderCheckResult(result)
    setCheckExitCode(result)
    return result
  }
  catch (cause) {
    reportError(cause, options.json)
  }
}
