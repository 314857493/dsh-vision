// Disposable-profile acceptance for one exact published DSH release.
//
// Usage: node scripts/test-dsh-compatibility.mjs 0.1.1-rc.2
//
// The test never touches the user's real DSH_HOME. It installs both local
// bundles into a temporary web profile, composes the config, waits for a real
// web-server readiness URL, uninstalls both bundles, and verifies removal.

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const supportedReleases = new Set([
  '0.1.0-rc.8',
  '0.1.1-rc.1',
  '0.1.1-rc.2',
  '0.1.2-rc.1',
  '0.2.1-rc.2',
  '0.4.0-rc.1',
])
const release = process.argv[2]
if (!supportedReleases.has(release)) {
  throw new Error(`expected one supported DSH release, got ${JSON.stringify(release)}`)
}

// DSH prereleases declare caret/tilde ranges on the shared Cordis packages.
// Newer Cordis releases can remove exports that an old DSH still imports
// (for example, DSH 0.1.2-rc.1's dsh-agent-presets imports `entryListSchema`
// from @deepseek-ai/cordis-plugin-include, which 1.0.8+ no longer exports).
// Pin each release's shared packages to the versions it shipped with so the
// acceptance run tests the plugin against an exact, reproducible DSH tree.
const releaseDependencyPins = {
  '0.1.0-rc.8': {
    '@deepseek-ai/cordis': '4.0.1',
    '@deepseek-ai/cordis-plugin-hmr': '1.0.16',
    '@deepseek-ai/cordis-plugin-timer': '1.1.3',
    '@deepseek-ai/cordis-plugin-loader': '1.0.2',
    '@deepseek-ai/cordis-plugin-include': '1.0.6',
  },
  '0.1.1-rc.1': {
    '@deepseek-ai/cordis': '4.0.1',
    '@deepseek-ai/cordis-plugin-hmr': '1.0.16',
    '@deepseek-ai/cordis-plugin-timer': '1.1.3',
    '@deepseek-ai/cordis-plugin-loader': '1.0.2',
    '@deepseek-ai/cordis-plugin-include': '1.0.6',
  },
  '0.1.1-rc.2': {
    '@deepseek-ai/cordis': '4.0.1',
    '@deepseek-ai/cordis-plugin-hmr': '1.0.16',
    '@deepseek-ai/cordis-plugin-timer': '1.1.3',
    '@deepseek-ai/cordis-plugin-loader': '1.0.2',
    '@deepseek-ai/cordis-plugin-include': '1.0.6',
  },
  '0.1.2-rc.1': {
    '@deepseek-ai/cordis': '4.0.2',
    '@deepseek-ai/schemastery': '3.18.2',
    '@deepseek-ai/cordis-plugin-hmr': '1.0.17',
    '@deepseek-ai/cordis-plugin-timer': '1.1.4',
    '@deepseek-ai/cordis-plugin-loader': '1.0.3',
    '@deepseek-ai/cordis-plugin-include': '1.0.7',
  },
  '0.2.1-rc.2': {
    '@deepseek-ai/cordis': '4.0.5',
    '@deepseek-ai/schemastery': '3.18.5',
    '@deepseek-ai/cordis-plugin-timer': '1.1.7',
    '@deepseek-ai/cordis-plugin-loader': '1.0.6',
    '@deepseek-ai/cordis-plugin-include': '1.0.10',
  },
  '0.4.0-rc.1': {
    '@deepseek-ai/cordis': '4.3.0',
    '@deepseek-ai/schemastery': '3.21.0',
    '@deepseek-ai/cordis-plugin-timer': '1.4.0',
    '@deepseek-ai/cordis-plugin-loader': '1.3.0',
    '@deepseek-ai/cordis-plugin-include': '1.3.0',
  },
}

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packagePaths = [
  resolve(repositoryRoot, 'packages/vision-tool'),
  resolve(repositoryRoot, 'packages/vision-route'),
]
const packageNames = ['dsh-vision-free-eyes', 'dsh-vision-proxy-route']
const profileHome = mkdtempSync(join(tmpdir(), `dsh-vision-${release}-`))
const runnerHome = mkdtempSync(join(tmpdir(), `dsh-vision-runner-${release}-`))
const sharedStore = join(tmpdir(), 'dsh-vision-compat-pnpm-store')
const sharedCache = join(tmpdir(), 'dsh-vision-compat-pnpm-cache')
const environment = {
  ...process.env,
  DSH_HOME: profileHome,
  DSH_TELEMETRY_MODE: 'DISABLED',
}
const dshBin = join(
  runnerHome,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'dsh.cmd' : 'dsh',
)

function installRunner() {
  writeFileSync(join(runnerHome, 'package.json'), `${JSON.stringify({
    name: 'dsh-vision-compat-runner',
    private: true,
    dependencies: { '@deepseek-ai/dsh': release },
  }, null, 2)}\n`)
  const workspaceLines = ['packages:', "  - '.'", 'overrides:']
  for (const [name, version] of Object.entries(releaseDependencyPins[release] ?? {})) {
    workspaceLines.push(`  '${name}': '${version}'`)
  }
  writeFileSync(join(runnerHome, 'pnpm-workspace.yaml'), `${workspaceLines.join('\n')}\n`)
  const result = spawnSync('pnpm', [
    'install',
    `--config.store-dir=${sharedStore}`,
    `--config.cache-dir=${sharedCache}`,
    '--config.strict-dep-builds=false',
    '--reporter=silent',
  ], {
    cwd: runnerHome,
    env: environment,
    encoding: 'utf8',
    timeout: 240_000,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`DSH ${release} runner install failed:\n${output}`)
  }
}

function runDsh(args, options = {}) {
  const result = spawnSync(dshBin, args, {
    cwd: repositoryRoot,
    env: environment,
    encoding: 'utf8',
    timeout: options.timeout ?? 180_000,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`DSH ${release} command failed (${args.join(' ')}):\n${output}`)
  }
  return output
}

async function startWebProfile() {
  await new Promise((resolveReady, rejectReady) => {
    const child = spawn(dshBin, [
      'web',
      '--no-open',
      '--port',
      '0',
    ], {
      cwd: repositoryRoot,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let ready = false
    let settled = false
    let timer
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) rejectReady(error)
      else resolveReady()
    }
    const inspect = (chunk) => {
      output += chunk.toString()
      if (!ready && /dsh web: http:\/\/127\.0\.0\.1:\d+/.test(output)) {
        ready = true
        child.kill('SIGTERM')
      }
    }
    child.stdout.on('data', inspect)
    child.stderr.on('data', inspect)
    child.on('error', finish)
    child.on('exit', (code, signal) => {
      if (ready) finish()
      else finish(new Error(`DSH ${release} web profile exited before readiness (${code ?? signal}):\n${output}`))
    })
    timer = setTimeout(() => {
      child.kill('SIGTERM')
      finish(new Error(`DSH ${release} web profile did not become ready:\n${output}`))
    }, 45_000)
  })
}

function assertManifestContract() {
  for (const packagePath of packagePaths) {
    const manifest = JSON.parse(readFileSync(join(packagePath, 'package.json'), 'utf8'))
    assert.equal(manifest.version, '0.1.6')
    assert.equal(manifest.engines?.node, '>=22')
    assert.equal(manifest.engines?.dsh, '>=0.1.0-rc.8 <0.5.0')
    assert.equal(manifest.dsh?.compatibility?.dsh, manifest.engines.dsh)
    assert.deepEqual(manifest.dsh?.compatibility?.profiles, ['web'])
    assert.equal(manifest.dsh?.compatibility?.dshReleases?.[release], 'compatible')
    assert.equal(manifest.scripts?.preinstall, undefined)
    assert.equal(manifest.scripts?.install, undefined)
    assert.equal(manifest.scripts?.postinstall, undefined)
    assert.equal(manifest.scripts?.prepare, undefined)
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      const official = Object.keys(manifest[field] ?? {}).filter(name => name.startsWith('@deepseek-ai/'))
      assert.deepEqual(official, [], `${manifest.name} must not install or peer-import official DSH packages`)
    }
  }
}

try {
  assertManifestContract()
  installRunner()

  // The first command initializes a disposable web profile and pins its own
  // pnpm store/cache to temporary paths before any package installation.
  runDsh(['plugin', '--profile', 'web', 'config', 'set', 'store-dir', sharedStore, '--location=project'])
  runDsh(['plugin', '--profile', 'web', 'config', 'set', 'cache-dir', sharedCache, '--location=project'])
  runDsh(['plugin', '--profile', 'web', 'add', ...packagePaths])

  const installedConfig = runDsh(['--profile', 'web', '--dump-config'])
  for (const packageName of packageNames) {
    assert.match(installedConfig, new RegExp(`# == ${packageName}\\n`))
  }

  await startWebProfile()

  runDsh(['plugin', '--profile', 'web', 'remove', ...packageNames])
  const removedConfig = runDsh(['--profile', 'web', '--dump-config'])
  for (const packageName of packageNames) {
    assert.doesNotMatch(removedConfig, new RegExp(`# == ${packageName}\\n`))
  }

  console.log(`OK: DSH ${release} disposable profile install/start/uninstall`)
} finally {
  rmSync(profileHome, { recursive: true, force: true })
  rmSync(runnerHome, { recursive: true, force: true })
}
