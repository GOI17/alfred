import type { CapacitorConfig } from '@capacitor/cli'

function httpsOrigin(value: string, name: string) {
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.origin !== value) {
    throw new Error(`${name} must be an HTTPS origin without a path or credentials.`)
  }
  return url
}

const workspace = process.env.ALFRED_MOBILE_WORKSPACE_ORIGIN
const access = process.env.ALFRED_MOBILE_ACCESS_ORIGIN
if (workspace) httpsOrigin(workspace, 'ALFRED_MOBILE_WORKSPACE_ORIGIN')
if (access && (!workspace || !httpsOrigin(access, 'ALFRED_MOBILE_ACCESS_ORIGIN').hostname.endsWith('.cloudflareaccess.com'))) {
  throw new Error('Use the exact Cloudflare Access team origin alongside ALFRED_MOBILE_WORKSPACE_ORIGIN.')
}

// Custom metadata only. Do not use Capacitor server.url or give remote pages the native bridge.
const config: CapacitorConfig & { workspaceOrigin?: string; workspaceAccessOrigin?: string } = {
  appId: 'org.alfredlabs.workspace.mobile',
  appName: 'Alfred Workspace',
  webDir: 'dist',
  ios: { preferredContentMode: 'mobile' },
  android: { allowMixedContent: false },
  ...(workspace ? { workspaceOrigin: workspace } : {}),
  ...(access ? { workspaceAccessOrigin: access } : {}),
}

export default config
