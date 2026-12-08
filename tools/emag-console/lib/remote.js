import { spawn } from 'node:child_process'

const MAX_OUTPUT = 200_000

/** Exécute un binaire sans shell, avec timeout dur. */
export function runCommand(file, args, { cwd, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now()
    let stdout = ''
    let stderr = ''
    let done = false

    const finish = (code, extra = '') => {
      if (done) return
      done = true
      resolve({
        code,
        stdout,
        stderr: stderr + extra,
        durationMs: Date.now() - started,
      })
    }

    let child
    try {
      child = spawn(file, args, { cwd, env: process.env })
    } catch (error) {
      finish(-1, String(error?.message || error))
      return
    }

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(-2, `\n[timeout après ${Math.round(timeoutMs / 1000)} s]`)
    }, timeoutMs)

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk
    })
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      finish(-1, String(error?.message || error))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      finish(code ?? -1)
    })
  })
}

export function sshTarget(config) {
  return `${config.serverUser}@${config.serverHost}`
}

/**
 * Exécute une commande sur la cible :
 *  - `local`  : cette machine (bash -lc), utile tant que PROD tourne dessus
 *  - `server` : le Mac mini, via ssh BatchMode
 */
export function runOnTarget(config, target, command, options = {}) {
  if (target === 'local') {
    return runCommand('/bin/bash', ['-lc', command], {
      cwd: config.localProjectDir,
      ...options,
    })
  }

  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=8',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ]
  if (config.sshIdentity) args.push('-i', config.sshIdentity)
  args.push(sshTarget(config), command)
  return runCommand('ssh', args, options)
}
