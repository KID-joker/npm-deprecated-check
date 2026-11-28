import type { CheckResult } from '../types'
import process from 'node:process'
import { error, log } from '../utils/console'

export function writeJson(value: unknown) {
  log(JSON.stringify(value, null, 2))
}

export function setCheckExitCode(result: CheckResult, failfast?: boolean) {
  if (result.hasErrors || (failfast && result.hasDeprecated))
    process.exitCode = 1
}

export function reportError(cause: unknown, json?: boolean) {
  const message = cause instanceof Error ? cause.message : String(cause)
  if (json)
    writeJson({ error: message })
  else
    error(message)
  process.exitCode = 1
}
