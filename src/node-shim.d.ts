// The worker runs on Node, but the plugin ships no @types/node: declare only what it uses.
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { maxBuffer?: number; timeout?: number },
    callback: (error: (Error & { code?: string | number }) | null, stdout: string, stderr: string) => void
  ): unknown
}

declare const process: { env: Record<string, string | undefined> }
