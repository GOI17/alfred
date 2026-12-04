export interface LocalWorkspaceRuntime {
  request(path: string, body: unknown, method: string, signal?: AbortSignal): Promise<unknown>
  subscribe(refresh: () => void): () => void
  defaultModel: string
}

let localRuntime: LocalWorkspaceRuntime | undefined
export function installLocalWorkspaceRuntime(runtime: LocalWorkspaceRuntime) { localRuntime = runtime }
export function localWorkspaceRuntime() { return localRuntime }

export async function api<T>(
  path: string,
  body?: unknown,
  method?: string,
  signal?: AbortSignal,
): Promise<T> {
  if (localRuntime) return await localRuntime.request(path, body, method || (body === undefined ? 'GET' : 'POST'), signal) as T
  const response = await fetch(`/api${path}`, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  const data = await response.json()
  if (!response.ok)
    throw new Error(
      typeof data.error === 'string' ? data.error : 'The operation could not be completed.',
    )
  return data
}
export function socketUrl(path: string) {
  return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api${path}`
}
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The operation could not be completed.'
}
