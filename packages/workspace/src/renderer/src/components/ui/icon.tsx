import type { ComponentType, CSSProperties } from 'react'
import { IconNew } from '@atlaskit/icon'
import type { NewCoreIconProps } from '@atlaskit/icon/types'
import AddGlyph from '@atlaskit/icon/core/add'
import AiAgentGlyph from '@atlaskit/icon/core/ai-agent'
import AiSparkleGlyph from '@atlaskit/icon/core/ai-sparkle'
import AngleBracketsGlyph from '@atlaskit/icon/core/angle-brackets'
import AppsGlyph from '@atlaskit/icon/core/apps'
import ArrowDownGlyph from '@atlaskit/icon/core/arrow-down'
import ArrowLeftGlyph from '@atlaskit/icon/core/arrow-left'
import ArrowRightGlyph from '@atlaskit/icon/core/arrow-right'
import ArrowUpGlyph from '@atlaskit/icon/core/arrow-up'
import ArrowUpRightGlyph from '@atlaskit/icon/core/arrow-up-right'
import AttachmentGlyph from '@atlaskit/icon/core/attachment'
import AutomationGlyph from '@atlaskit/icon/core/automation'
import BranchGlyph from '@atlaskit/icon/core/branch'
import CaptureGlyph from '@atlaskit/icon/core/capture'
import ChangesGlyph from '@atlaskit/icon/core/changes'
import CheckMarkGlyph from '@atlaskit/icon/core/check-mark'
import ChevronDownGlyph from '@atlaskit/icon/core/chevron-down'
import ChevronLeftGlyph from '@atlaskit/icon/core/chevron-left'
import ChevronRightGlyph from '@atlaskit/icon/core/chevron-right'
import ChevronUpGlyph from '@atlaskit/icon/core/chevron-up'
import CloseGlyph from '@atlaskit/icon/core/close'
import CommentGlyph from '@atlaskit/icon/core/comment'
import CommentAddGlyph from '@atlaskit/icon/core/comment-add'
import CommitGlyph from '@atlaskit/icon/core/commit'
import CompassGlyph from '@atlaskit/icon/core/compass'
import ComponentGlyph from '@atlaskit/icon/core/component'
import CopyGlyph from '@atlaskit/icon/core/copy'
import CustomizeGlyph from '@atlaskit/icon/core/customize'
import DashboardGlyph from '@atlaskit/icon/core/dashboard'
import DataFlowGlyph from '@atlaskit/icon/core/data-flow'
import DeleteGlyph from '@atlaskit/icon/core/delete'
import DeviceMobileGlyph from '@atlaskit/icon/core/device-mobile'
import DiscoveryGlyph from '@atlaskit/icon/core/discovery'
import DownloadGlyph from '@atlaskit/icon/core/download'
import EditGlyph from '@atlaskit/icon/core/edit'
import ErrorGlyph from '@atlaskit/icon/core/error'
import FileGlyph from '@atlaskit/icon/core/file'
import FilesGlyph from '@atlaskit/icon/core/files'
import FocusAreaGlyph from '@atlaskit/icon/core/focus-area'
import FolderClosedGlyph from '@atlaskit/icon/core/folder-closed'
import FolderOpenGlyph from '@atlaskit/icon/core/folder-open'
import FullscreenEnterGlyph from '@atlaskit/icon/core/fullscreen-enter'
import FullscreenExitGlyph from '@atlaskit/icon/core/fullscreen-exit'
import GlobeGlyph from '@atlaskit/icon/core/globe'
import HeadphonesGlyph from '@atlaskit/icon/core/headphones'
import LayoutTwoColumnsGlyph from '@atlaskit/icon/core/layout-two-columns'
import LinkGlyph from '@atlaskit/icon/core/link'
import LinkBrokenGlyph from '@atlaskit/icon/core/link-broken'
import LinkExternalGlyph from '@atlaskit/icon/core/link-external'
import ListChecklistGlyph from '@atlaskit/icon/core/list-checklist'
import MenuGlyph from '@atlaskit/icon/core/menu'
import MergeSuccessGlyph from '@atlaskit/icon/core/merge-success'
import MicrophoneGlyph from '@atlaskit/icon/core/microphone'
import MinusGlyph from '@atlaskit/icon/core/minus'
import NotificationGlyph from '@atlaskit/icon/core/notification'
import PageGlyph from '@atlaskit/icon/core/page'
import PanelLeftGlyph from '@atlaskit/icon/core/panel-left'
import PanelRightGlyph from '@atlaskit/icon/core/panel-right'
import PinGlyph from '@atlaskit/icon/core/pin'
import PowerPlugGlyph from '@atlaskit/icon/core/power-plug'
import ProjectGlyph from '@atlaskit/icon/core/project'
import PullRequestGlyph from '@atlaskit/icon/core/pull-request'
import PulseGlyph from '@atlaskit/icon/core/pulse'
import QuestionCircleGlyph from '@atlaskit/icon/core/question-circle'
import RefreshGlyph from '@atlaskit/icon/core/refresh'
import RetryGlyph from '@atlaskit/icon/core/retry'
import ScorecardGlyph from '@atlaskit/icon/core/scorecard'
import SearchGlyph from '@atlaskit/icon/core/search'
import SettingsGlyph from '@atlaskit/icon/core/settings'
import ShapesGlyph from '@atlaskit/icon/core/shapes'
import ShieldGlyph from '@atlaskit/icon/core/shield'
import ShowMoreHorizontalGlyph from '@atlaskit/icon/core/show-more-horizontal'
import SidebarCollapseGlyph from '@atlaskit/icon/core/sidebar-collapse'
import SidebarExpandGlyph from '@atlaskit/icon/core/sidebar-expand'
import StarUnstarredGlyph from '@atlaskit/icon/core/star-unstarred'
import StatusVerifiedGlyph from '@atlaskit/icon/core/status-verified'
import TableColumnAddLeftGlyph from '@atlaskit/icon/core/table-column-add-left'
import TableColumnAddRightGlyph from '@atlaskit/icon/core/table-column-add-right'
import TableColumnMoveLeftGlyph from '@atlaskit/icon/core/table-column-move-left'
import TableColumnMoveRightGlyph from '@atlaskit/icon/core/table-column-move-right'
import TargetGlyph from '@atlaskit/icon/core/target'
import TaskGlyph from '@atlaskit/icon/core/task'
import UndoGlyph from '@atlaskit/icon/core/undo'
import UploadGlyph from '@atlaskit/icon/core/upload'
import VideoPauseGlyph from '@atlaskit/icon/core/video-pause'
import VideoPlayGlyph from '@atlaskit/icon/core/video-play'
import VideoStopGlyph from '@atlaskit/icon/core/video-stop'
import WarningGlyph from '@atlaskit/icon/core/warning'

export type WorkspaceIcon = ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>

// Keep each control's existing icon dimensions while Atlaskit supplies the glyph.
// Icons are decorative; give the containing control an accessible label.
function icon(glyph: ComponentType<NewCoreIconProps> | { default: ComponentType<NewCoreIconProps> }): WorkspaceIcon {
  // Atlaskit publishes these subpaths as CommonJS. Vite's development
  // prebundler can leave the CommonJS exports object as the default import.
  const Glyph = 'default' in glyph ? glyph.default : glyph
  return function WorkspaceGlyph({ size = 16, className }) {
    return <span className={className} data-workspace-icon="" aria-hidden="true" style={{ '--workspace-icon-size': `${size}px` } as CSSProperties}>
      <Glyph label="" />
    </span>
  }
}

export const Activity = icon(PulseGlyph)
export const ArrowDown = icon(ArrowDownGlyph)
export const ArrowLeft = icon(ArrowLeftGlyph)
export const ArrowRight = icon(ArrowRightGlyph)
export const ArrowUp = icon(ArrowUpGlyph)
export const ArrowUpRight = icon(ArrowUpRightGlyph)
export const Atom = icon(ComponentGlyph)
// These two glyphs are not in the installed Atlaskit core catalog.
export const AudioWaveform = icon((props) => <IconNew {...props} name="AudioWaveformIcon"
  dangerouslySetGlyph='<path d="M2 7v2m3-5v8m3-10v12m3-10v8m3-5v2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' />)
export const Bell = icon(NotificationGlyph)
export const Bot = icon(AiAgentGlyph)
export const Check = icon(CheckMarkGlyph)
export const ChevronDown = icon(ChevronDownGlyph)
export const ChevronLeft = icon(ChevronLeftGlyph)
export const ChevronRight = icon(ChevronRightGlyph)
export const ChevronUp = icon(ChevronUpGlyph)
export const ClipboardList = icon(ListChecklistGlyph)
export const Code = icon(AngleBracketsGlyph)
export const Columns2 = icon(LayoutTwoColumnsGlyph)
export const Compass = icon(CompassGlyph)
export const Copy = icon(CopyGlyph)
export const Download = icon(DownloadGlyph)
export const Ellipsis = icon(ShowMoreHorizontalGlyph)
export const ErrorIcon = icon(ErrorGlyph)
export const ExternalLink = icon(LinkExternalGlyph)
export const FileCheck2 = icon(TaskGlyph)
export const FileDiff = icon(ChangesGlyph)
export const FileIcon = icon(FileGlyph)
export const FileSearch = icon(DiscoveryGlyph)
export const FileText = icon(PageGlyph)
export const Files = icon(FilesGlyph)
export const Folder = icon(FolderClosedGlyph)
export const FolderOpen = icon(FolderOpenGlyph)
export const Gauge = icon(ScorecardGlyph)
export const GitBranch = icon(BranchGlyph)
export const GitCommitHorizontal = icon(CommitGlyph)
export const GitFork = icon(DataFlowGlyph)
export const GitMerge = icon(MergeSuccessGlyph)
export const GitPullRequest = icon(PullRequestGlyph)
export const Globe = icon(GlobeGlyph)
export const Headphones = icon(HeadphonesGlyph)
export const Layers = icon(AppsGlyph)
export const Link2 = icon(LinkGlyph)
export const Maximize2 = icon(FullscreenEnterGlyph)
export const Menu = icon(MenuGlyph)
export const MessageSquare = icon(CommentGlyph)
export const MessageSquarePlus = icon(CommentAddGlyph)
export const Mic = icon(MicrophoneGlyph)
export const Minimize2 = icon(FullscreenExitGlyph)
export const Minus = icon(MinusGlyph)
export const MousePointer2 = icon(FocusAreaGlyph)
export const OfflineIcon = icon(LinkBrokenGlyph)
export const Orbit = icon(TargetGlyph)
export const PanelLeft = icon(PanelLeftGlyph)
export const PanelLeftClose = icon(SidebarCollapseGlyph)
export const PanelLeftOpen = icon(SidebarExpandGlyph)
export const PanelRight = icon(PanelRightGlyph)
export const Dashboard = icon(DashboardGlyph)
export const Paperclip = icon(AttachmentGlyph)
export const PauseIcon = icon(VideoPauseGlyph)
export const Pencil = icon(EditGlyph)
export const Pin = icon(PinGlyph)
export const Play = icon(VideoPlayGlyph)
export const Plug = icon(PowerPlugGlyph)
export const Plus = icon(AddGlyph)
export const ProjectIcon = icon(ProjectGlyph)
export const RefreshCw = icon(RefreshGlyph)
export const RotateCcw = icon(RetryGlyph)
export const RotateCw = icon(RefreshGlyph)
export const ScanQrCode = icon(CaptureGlyph)
export const Search = icon(SearchGlyph)
export const Settings = icon(SettingsGlyph)
export const Settings2 = icon(CustomizeGlyph)
export const Shapes = icon(ShapesGlyph)
export const Shield = icon(ShieldGlyph)
export const ShieldAlert = icon(WarningGlyph)
export const ShieldCheck = icon(StatusVerifiedGlyph)
export const ShieldQuestion = icon(QuestionCircleGlyph)
export const SlidersHorizontal = icon(CustomizeGlyph)
export const Smartphone = icon(DeviceMobileGlyph)
export const Sparkles = icon(AiSparkleGlyph)
export const Square = icon(VideoStopGlyph)
export const Star = icon(StarUnstarredGlyph)
export const TableColumnAddLeft = icon(TableColumnAddLeftGlyph)
export const TableColumnAddRight = icon(TableColumnAddRightGlyph)
export const TableColumnMoveLeft = icon(TableColumnMoveLeftGlyph)
export const TableColumnMoveRight = icon(TableColumnMoveRightGlyph)
export const Terminal = icon((props) => <IconNew {...props} name="TerminalIcon"
  dangerouslySetGlyph='<rect x="1.25" y="2.25" width="13.5" height="11.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m4 5.5 2 2-2 2m4 0h3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' />)
export const Trash2 = icon(DeleteGlyph)
export const Undo2 = icon(UndoGlyph)
export const Upload = icon(UploadGlyph)
export const X = icon(CloseGlyph)
export const Zap = icon(AutomationGlyph)

export function DisclosureChevron() {
  return <ChevronRight className="workspace-disclosure-chevron" size={14} />
}
