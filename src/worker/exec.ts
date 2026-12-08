// Running other programs (gh, orca) from the worker. Everything that spawns goes through `run`,
// which tests replace with setRunner.
import { execFile } from 'node:child_process'

export type Run = (file: string, args: string[]) => Promise<string>
export type ExecError = Error & { code?: string | number; stderr?: string; stdout?: string }

const execRun: Run = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { maxBuffer: 32 * 1024 * 1024, timeout: 60_000 }, (error, stdout, stderr) => {
      if (error) {
        Object.assign(error, { stderr: String(stderr), stdout: String(stdout) })
        reject(error)
      } else resolve(String(stdout))
    })
  })

let run: Run = execRun

/** Tests swap the process runner; Orca never calls this. Pass null to restore the real one. */
export function setRunner(next: Run | null): void {
  run = next ?? execRun
}

/**
 * Runs the first candidate that exists (Orca may start the worker without the login shell's
 * PATH, so callers list the usual install places too). ENOENT moves on; any other failure throws.
 */
export async function runFirst(candidates: string[], args: string[]): Promise<string> {
  for (const file of candidates) {
    try {
      return await run(file, args)
    } catch (error) {
      if ((error as ExecError).code === 'ENOENT') continue
      throw error
    }
  }
  throw Object.assign(new Error(`${candidates[0]} not found`), { code: 'ENOENT' })
}
