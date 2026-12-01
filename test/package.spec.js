/* eslint-disable no-control-regex */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { exec, execFile } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify, stripVTControlCharacters } from 'node:util'
import { coerce, satisfies } from 'semver'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const cli = path.resolve(__dirname, '../dist/cli.mjs')

// Regex to match ANSI-formatted deprecation warnings (yellowBright = \u001B[93m)
const deprecatedRegex = /^\u001B\[93mDeprecated:/gm

test('package tests', async (t) => {
  await t.test('check that a deprecated package is detected', (_t, done) => {
    exec(`node ${cli} package request`, (_error, stdout, _stderr) => {
      assert.match(stdout, deprecatedRegex, 'Expected "Deprecated" to be mentioned in output.')
      done()
    })
  })

  await t.test('check that a non-deprecated package is not detected as deprecated', (_t, done) => {
    exec(`node ${cli} package eslint`, (_error, stdout, _stderr) => {
      assert.doesNotMatch(stdout, deprecatedRegex, 'Not expected "Deprecated" to be mentioned in output.')
      done()
    })
  })
})

test('shows minimum upgrade version for deprecated package', async (t) => {
  await t.test('should display minimum upgrade version', async () => {
    // Deprecation metadata can change even for pinned public package versions.
    const metadata = {
      'name': 'upgrade-fixture',
      'dist-tags': { latest: '2.0.0' },
      'time': { '1.0.0': '2024-01-01T00:00:00.000Z' },
      'versions': {
        '2.0.0': {},
        '1.1.0': { deprecated: 'Unsupported' },
        '2.0.0-alpha.0': {},
        '1.0.0': { deprecated: 'Unsupported' },
      },
    }
    const source = `globalThis.fetch = async () => Response.json(${JSON.stringify(metadata)})`
    const preload = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--import',
      preload,
      cli,
      'package',
      'upgrade-fixture',
      '-r',
      '1.0.0',
      '--registry',
      'https://registry.example.test/',
    ])
    const match = stripVTControlCharacters(stdout).match(/Minimum upgrade version:\s*\[([^\]]+)\]/)
    assert.ok(match, 'Expected minimum upgrade version to be mentioned.')
    assert.equal(match[1], '2.0.0-alpha.0')
  })
})

test('shows no-upgrade message when no upgrade available', async (t) => {
  await t.test('should display no-upgrade message', (_t, done) => {
    exec(`node ${cli} package vue-cli`, (_error, stdout, _stderr) => {
      assert.ok(/no upgradable versions\./.test(stdout), 'Expected "no upgradable versions" message to be mentioned.')
      done()
    })
  })
})

test('engine requirements for Node versions', async (t) => {
  const currentNode = coerce(process.version)
  const requiredNode = '^18.18.0 || ^20.9.0 || >=21.1.0'
  if (satisfies(currentNode, requiredNode)) {
    await t.test('check that the current environment meets the Node.js version range required for eslint', (_t, done) => {
      exec(`node ${cli} package eslint -r 9.35.0`, (_error, stdout, _stderr) => {
        assert.ok(!/required node/.test(stdout), 'Not expected "required node" to be mentioned in deprecation warning.')
        done()
      })
    })
  }
  else {
    await t.test('check that the current environment doesn\'t meet the Node.js version range required for eslint', (_t, done) => {
      exec(`node ${cli} package eslint -r 9.35.0`, (_error, stdout, _stderr) => {
        assert.ok(/required node/.test(stdout), 'Expected "required node" to be mentioned in deprecation warning.')
        done()
      })
    })
  }
})

test('minimum Node version summary', async (t) => {
  await t.test('should display minimum Node version required by all dependencies', (_t, done) => {
    exec(`node ${cli} package eslint -r 9.35.0`, (_error, stdout, _stderr) => {
      assert.ok(/📊 Node Version Summary:/.test(stdout), 'Expected "Node Version Summary" to be shown.')
      assert.ok(/Minimum engines\.node:/.test(stdout), 'Expected minimum engines.node message.')
      done()
    })
  })

  await t.test('should show minimum Node version for packages with requirements', (_t, done) => {
    exec(`node ${cli} package eslint -r 9.35.0`, (_error, stdout, _stderr) => {
      // eslint 9.35.0 requires ^18.18.0 || ^20.9.0 || >=21.1.0, minimum is 18.18.0
      assert.ok(/18\.18\.0/.test(stdout), 'Expected minimum version 18.18.0 to be displayed.')
      done()
    })
  })
})

test('compatible version suggestion', async (t) => {
  const currentNode = coerce(process.version)
  const requiredNode = '^18.18.0 || ^20.9.0 || >=21.1.0'

  if (!satisfies(currentNode, requiredNode)) {
    await t.test('should suggest compatible version when Node requirement not met', (_t, done) => {
      exec(`node ${cli} package eslint -r 9.35.0`, (_error, stdout, _stderr) => {
        assert.ok(/Compatible version for current Node:/.test(stdout), 'Expected compatible version suggestion.')
        done()
      })
    })
  }
  else {
    await t.test('should not suggest compatible version when Node requirement is met', (_t, done) => {
      exec(`node ${cli} package eslint -r 9.35.0`, (_error, stdout, _stderr) => {
        assert.ok(!/Compatible version for current Node:/.test(stdout), 'Not expected compatible version when requirements are met.')
        done()
      })
    })
  }
})
