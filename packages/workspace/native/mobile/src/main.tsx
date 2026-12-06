import { installLocalWorkspaceRuntime } from '../../../src/renderer/src/api'
import { mobileRuntime } from './runtime'

installLocalWorkspaceRuntime(mobileRuntime)
if (import.meta.env.VITE_ALFRED_IPHONE_LIVE_PREVIEW === '1') {
  void import('./live-preview').then(({ mountLivePreview }) => mountLivePreview())
}
void import('../../../src/renderer/src/main')
