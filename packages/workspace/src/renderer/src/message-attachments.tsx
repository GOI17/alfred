import { useState } from 'react'
import { Download, Paperclip } from './components/ui/icon'
import type { Attachment } from '../../shared/attachments'
import { Dialog } from './components/ui/dialog'
import { useUI } from './ui-preferences'

export function MessageAttachments({ files }: { files: Attachment[] }) {
  const { t } = useUI()
  const [preview, setPreview] = useState<Attachment | null>(null)
  return <>
    <div className="attachment-list" aria-label={t('Attachments', 'Adjuntos')}>
      {files.map((file, index) => <button type="button" className="attachment-chip" key={index} aria-haspopup="dialog"
        aria-label={`${t('Preview', 'Ver')}: ${file.name}`} title={file.name} onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setPreview(file)
        }}><Paperclip size={14} aria-hidden="true" /><span>{file.name}</span></button>)}
    </div>
    {preview && <AttachmentPreview key={`${preview.mediaType}:${preview.name}`} file={preview} onClose={() => setPreview(null)} />}
  </>
}

export function AttachmentPreview({ file, onClose }: { file: Attachment; onClose: () => void }) {
  const { t } = useUI()
  const [imageFailed, setImageFailed] = useState(false)
  const [text] = useState(() => {
    if (file.mediaType !== 'text/plain') return null
    try {
      return new TextDecoder().decode(Uint8Array.from(atob(file.data), (byte) => byte.charCodeAt(0)))
    } catch { return null }
  })
  const src = `data:${file.mediaType};base64,${file.data}`
  const unavailable = file.mediaType === 'text/plain' ? text === null : imageFailed
  return <Dialog open title={file.name} description="" className="attachment-preview" onClose={onClose}>
    {unavailable ? <p role="status" className="muted">{t('This attachment could not be previewed.', 'No se pudo mostrar la vista previa de este adjunto.')}</p>
      : text !== null ? <pre className="attachment-preview-text" tabIndex={0} role="region" aria-label={t('File contents', 'Contenido del archivo')}>{text || t('Empty file', 'Archivo vacío')}</pre>
      : <img className="attachment-preview-image" src={src} alt={file.name} onError={() => setImageFailed(true)} />}
    <div className="attachment-preview-actions">
      <a className="attachment-chip" href={src} download={file.name}><Download size={16} aria-hidden="true" />{t('Download', 'Descargar')}</a>
    </div>
  </Dialog>
}
