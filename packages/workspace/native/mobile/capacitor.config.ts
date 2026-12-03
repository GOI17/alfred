import type { CapacitorConfig } from '@capacitor/cli'

export default {
  appId: 'org.alfredlabs.workspace.mobile',
  appName: 'Alfred Workspace',
  webDir: 'dist',
  ios: { preferredContentMode: 'mobile' },
  android: { allowMixedContent: false },
} satisfies CapacitorConfig
