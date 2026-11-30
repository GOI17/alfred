import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Check, ChevronDown, ChevronRight, RotateCcw, Search, Zap } from './components/ui/icon'
import type { ProviderId, PublicState } from '../../shared/contracts'
import type { ModelOptions } from '../../shared/reasoning-effort'
import { apiProviderId } from '../../shared/contracts'
import { isLoopbackHost } from '../../shared/loopback-host'
import { api, errorMessage } from './api'
import { Button } from './components/ui/button'
import { ProviderLogo } from './components/provider-logo'
import { catalogKey, catalogScope, useModelCatalogs, type CatalogModel as ModelOption } from './model-catalog'
import { providerNames } from './provider-names'
import { useUI } from './ui-preferences'
import './assets/model-picker.css'

const modelKey = (model: ModelOption) => `${model.connection}:${model.id}`
const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
const providerGroup = (id: ProviderId) => id === 'chatgpt' ? 'openai' : id
export function ModelPicker({ state, provider, onSelect, settings, disabled }: {
  state: PublicState; provider: ProviderId; onSelect: (provider: ProviderId) => void
  settings: () => void; disabled: boolean
}) {
  const { t } = useUI()
  const pickerId = useId()
  const browserId = useId()
  const speedHintId = useId()
  const unavailableSpeedId = useId()
  const speedToggle = useRef<HTMLButtonElement>(null)
  const speedHint = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [draftKey, setDraftKey] = useState('')
  const [draftOptions, setDraftOptions] = useState<ModelOptions>({})
  const [open, setOpen] = useState(false)
  const [browsing, setBrowsing] = useState(false)
  const [view, setView] = useState(providerGroup(provider))
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)
  const [saveError, setSaveError] = useState('')
  const connected = (id: ProviderId) => id === 'chatgpt'
    ? state.chatgpt.accounts.some((account) => account.id === state.chatgpt.active && account.connected)
    : state.providers.some((item) => item.id === id)
  const groupConnected = (id: ProviderId) => connected(id) || (id === 'openai' && connected('chatgpt'))
  const available = groupConnected(view)
  const connections: ProviderId[] = view === 'openai'
    ? (provider === 'chatgpt' ? ['chatgpt', 'openai'] : ['openai', 'chatgpt']) : [view]
  const { models, waiting, showLoading, error, retry } = useModelCatalogs(state, connections, open)
  const draftModelKey = (model: ModelOption) => `${catalogKey(state, model.connection)}:${model.id}`
  const draft = draftKey && models.find(model => draftModelKey(model) === draftKey)
  const activeModel = provider === 'chatgpt'
    ? state.chatgpt.accounts.find((account) => account.id === state.chatgpt.active)?.model
    : state.providers.find((item) => item.id === provider)?.model
  const activeOptions = state.providers.find(item => item.id === provider && item.model === activeModel)
  const activeEffort = activeOptions?.reasoningEffort
  const selected = draft || models.find(model => modelKey(model) === `${provider}:${activeModel}`)
  const levels = selected?.reasoningEfforts || []
  const options = draft ? draftOptions : activeOptions
  const effort = options?.reasoningEffort
  const tiers = selected?.serviceTiers || []
  const speed = options?.serviceTier && tiers.includes(options.serviceTier) ? options.serviceTier : ''
  const fasterTier = tiers[0]
  const canToggleSpeed = !!fasterTier && !saving
  const speedLabels = { priority: t('Fast (priority)', 'Rápida (prioritaria)'), fast: t('Fast', 'Rápida'), ultrafast: t('Ultrafast', 'Ultrarrápida') }
  const standardSpeedLabel = t('Standard speed', 'Velocidad estándar')
  const moreUsage = t('More usage', 'Mayor consumo')
  const nextSpeedLabel = speed ? standardSpeedLabel : fasterTier && speedLabels[fasterTier]
  const defaultLabel = t('Provider default', 'Predeterminado del proveedor')
  const effortIndex = effort ? levels.indexOf(effort) + 1 : 0
  const effortLabels = { none: t('None', 'Ninguno'), minimal: t('Minimal', 'Mínimo'), low: t('Low', 'Bajo'), medium: t('Medium', 'Medio'), high: t('High', 'Alto'), xhigh: t('Extra high', 'Muy alto'), max: t('Maximum', 'Máximo') }
  const reasoningLabel = t('Reasoning effort', 'Esfuerzo de razonamiento')
  const effortLabel = effortIndex && effort ? effortLabels[effort] : defaultLabel
  const modelName = selected?.name || (view === providerGroup(provider) && activeModel) || t('Browse models', 'Explorar modelos')
  const terms = normalize(query.trim()).split(/\s+/).filter(Boolean)
  const results = models.filter(model => terms.every(term => normalize(`${model.name} ${model.id} ${providerNames[model.connection]}`).includes(term)))
  const canApply = !!selected && (!draftKey || !!draft) && !saving && (!browsing || results.includes(selected))
  function choose(model: ModelOption) {
    const saved = state.providers.find(item => item.id === model.connection && item.model === model.id)
    setDraftKey(draftModelKey(model)); setDraftOptions({ reasoningEffort: saved?.reasoningEffort, serviceTier: saved?.serviceTier }); setSaveError('')
  }
  function adjust(patch: ModelOptions) {
    if (!selected) return
    setDraftKey(draftModelKey(selected)); setDraftOptions({ reasoningEffort: effort, serviceTier: speed || undefined, ...patch }); setSaveError('')
  }
  function changeEffort(index: number) {
    if (!selected || saving || index === effortIndex) return
    adjust({ reasoningEffort: levels[index - 1] })
    if (navigator.platform.startsWith('Mac') && navigator.maxTouchPoints < 2 && isLoopbackHost(location.hostname)) {
      // Desktop browsers don't expose the Mac trackpad through navigator.vibrate.
      void api('/reasoning-haptics', undefined, 'POST').catch(() => {})
    } else {
      navigator.vibrate?.(10)
    }
  }
  useLayoutEffect(() => {
    const panel = popover.current, anchor = trigger.current
    if (!open || !panel || !anchor) return
    panel.showPopover()
    const viewport = window.visualViewport
    const position = () => {
      const gap = 8, edge = 8
      const bounds = anchor.getBoundingClientRect()
      const left = (viewport?.offsetLeft ?? 0) + edge
      const top = (viewport?.offsetTop ?? 0) + edge
      const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 2 * edge
      const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * edge
      panel.style.maxWidth = `${Math.max(0, right - left)}px`
      const above = bounds.top - gap - top
      const below = bottom - bounds.bottom - gap
      const placeAbove = panel.scrollHeight + 2 <= above || above >= below
      panel.style.maxHeight = `${Math.max(0, placeAbove ? above : below)}px`
      const { width, height } = panel.getBoundingClientRect()
      panel.style.left = `${Math.max(left, Math.min(right - width, bounds.left + (bounds.width - width) / 2))}px`
      panel.style.top = `${placeAbove ? bounds.top - gap - height : bounds.bottom + gap}px`
    }
    position()
    panel.focus({ preventScroll: true })
    const observer = new ResizeObserver(position)
    observer.observe(panel)
    observer.observe(anchor)
    const dismissOutside = (event: Event) => {
      if (lock.current || event.composedPath().includes(panel) || event.composedPath().includes(anchor)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    document.addEventListener('focusin', dismissOutside)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', dismissOutside, true)
      document.removeEventListener('focusin', dismissOutside)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
      if (panel.matches(':popover-open')) panel.hidePopover()
    }
  }, [open])
  useLayoutEffect(() => {
    if (open && browsing) search.current?.focus({ preventScroll: true })
  }, [open, browsing])
  useLayoutEffect(() => {
    const button = speedToggle.current, hint = speedHint.current, panel = popover.current
    if (!open || !canToggleSpeed || !button || !hint || !panel) return
    // A nested popover keeps the hint above the card without clipping at its scroll boundary.
    hint.showPopover()
    const viewport = window.visualViewport
    const position = () => {
      const bounds = button.getBoundingClientRect()
      const left = (viewport?.offsetLeft ?? 0) + 8
      const top = (viewport?.offsetTop ?? 0) + 8
      const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 16
      const bottom = top + (viewport?.height ?? window.innerHeight) - 16
      hint.style.maxWidth = `${Math.max(0, right - left)}px`
      const { width, height } = hint.getBoundingClientRect()
      hint.style.left = `${Math.max(left, Math.min(right - width, bounds.left + (bounds.width - width) / 2))}px`
      const above = panel.getBoundingClientRect().top - height - 6
      hint.style.top = `${above >= top ? above : Math.max(top, Math.min(bottom - height, bounds.bottom + 6))}px`
    }
    const observer = new ResizeObserver(position)
    observer.observe(hint)
    observer.observe(panel)
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
      if (hint.matches(':popover-open')) hint.hidePopover()
    }
  }, [open, canToggleSpeed])
  async function save() {
    if (lock.current || !selected || !canApply) return
    const model = selected
    const key = catalogKey(state, model.connection)
    if (!key) return
    lock.current = true; setSaving(true); setSaveError('')
    try {
      await api(`/providers/${model.connection}/model${catalogScope(key)}`, { model: model.id, reasoningEffort: effortIndex ? effort : null, serviceTier: speed || null }, 'PUT')
      onSelect(model.connection); close()
    } catch (error) { setSaveError(errorMessage(error)) }
    finally { lock.current = false; setSaving(false) }
  }
  function close() {
    if (popover.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true })
    setOpen(false)
  }
  function handleEscape(event: KeyboardEvent<HTMLElement>) {
    if (!open || event.key !== 'Escape' || event.nativeEvent.isComposing) return false
    event.preventDefault()
    event.stopPropagation()
    if (!lock.current) close()
    return true
  }
  function show(anchor: HTMLButtonElement) {
    if (open) {
      if (!lock.current) close()
      return
    }
    trigger.current = anchor
    const group = providerGroup(provider)
    setQuery(''); setDraftKey(''); setDraftOptions({}); setView(group); setSaveError('')
    setBrowsing(!activeModel || !connected(provider)); setOpen(true)
  }
  return <>
    <Button variant="secondary" data-control="model-picker-trigger" disabled={disabled} commandIcon={Zap} aria-expanded={open} aria-controls={open ? pickerId : undefined} onClick={event => show(event.currentTarget)} onKeyDown={handleEscape} aria-label={`${t('Select model', 'Seleccionar modelo')}: ${activeModel || providerNames[providerGroup(provider)]}`} title={activeEffort ? `${activeModel} · ${effortLabels[activeEffort]}` : activeModel}>
      <ProviderLogo provider={provider} decorative /><span className="model-picker-label">{activeModel || providerNames[providerGroup(provider)]}</span><ChevronDown size={14} />
    </Button>
    {open && <div id={pickerId} ref={popover} popover="manual" role="region" tabIndex={-1} aria-label={t('Select model', 'Seleccionar modelo')}
      className={`model-picker-popover${browsing ? '' : ' model-picker-compact'}`}
      onKeyDown={event => {
        if (handleEscape(event) || event.defaultPrevented || event.key !== 'Enter' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        const target = event.target
        if (!(target instanceof HTMLElement) || target.closest('button, a, summary, select, textarea, [contenteditable="true"]')) return
        // Do not let Enter in search or on the slider submit the chat form.
        event.preventDefault()
        if (!event.repeat) void save()
      }}>
      <div className="model-effort">
        <div className="model-effort-heading">
          <div className="model-speed-control">
            <button ref={speedToggle} className="model-speed-toggle" type="button" disabled={!canToggleSpeed}
              aria-label={t('Fast response speed', 'Velocidad de respuesta rápida')} aria-pressed={!!speed}
              aria-describedby={fasterTier ? speedHintId : selected ? unavailableSpeedId : undefined}
              onClick={() => adjust({ serviceTier: speed ? undefined : fasterTier })}>
              <Zap size={16} aria-hidden="true" />
            </button>
            <div ref={speedHint} id={speedHintId} popover="manual" role="tooltip" className="model-speed-hint">
              <span>{nextSpeedLabel}</span>
              {!speed && <small>{moreUsage}</small>}
            </div>
          </div>
          <div className="model-effort-summary">
            {levels.length > 0 && <span className="model-effort-label">{reasoningLabel}</span>}
            <strong>{levels.length > 0 ? effortLabel : t('Model', 'Modelo')}</strong>
            <button className="model-browser-toggle" type="button" aria-expanded={browsing} aria-controls={browserId} disabled={saving}
              title={browsing ? t('Hide model list', 'Ocultar lista de modelos') : t('Browse models', 'Explorar modelos')}
              onClick={event => { if (browsing) event.currentTarget.focus({ preventScroll: true }); setQuery(''); setBrowsing(!browsing) }}>
              <span>{modelName}</span>{browsing ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            </button>
          </div>
          {levels.length > 0 && <Button command={false} type="button" size="icon" variant="ghost" aria-label={t('Reset reasoning effort', 'Restablecer esfuerzo de razonamiento')} disabled={saving || !effortIndex} onClick={() => changeEffort(0)}><RotateCcw size={16} /></Button>}
        </div>
        {selected && (fasterTier
          ? <p className="model-picker-status model-speed-touch-summary muted">
            {t('Current speed', 'Velocidad actual')}: {speed ? speedLabels[speed] : standardSpeedLabel}.{' '}
            {t('Switch to', 'Cambiar a')}: {nextSpeedLabel}{!speed && ` · ${moreUsage}`}.
          </p>
          : <p id={unavailableSpeedId} className="model-picker-status muted">{t('Speed is not adjustable for this model.', 'La velocidad no se puede ajustar en este modelo.')}</p>)}
        {selected && levels.length > 0 && <div className="model-effort-slider" style={{ '--effort-progress': effortIndex / levels.length } as CSSProperties}>
          <div className="model-effort-track" aria-hidden="true">
            <div className="model-effort-dots">
              {[null, ...levels].map((level, index) => <span key={level ?? 'default'} data-filled={index <= effortIndex} />)}
            </div>
          </div>
          <input type="range" min={0} max={levels.length} step={1} value={effortIndex} disabled={saving} aria-label={reasoningLabel} aria-valuetext={effortLabel} onChange={event => changeEffort(event.currentTarget.valueAsNumber)} />
        </div>}
        {selected && !levels.length && <p className="model-picker-status muted">{t('Reasoning effort is not adjustable for this model.', 'El nivel de razonamiento no se puede ajustar en este modelo.')}</p>}
        {!browsing && showLoading && <p className="model-picker-status muted" role="status">{t('Loading models', 'Cargando modelos')}…</p>}
      </div>
      {error && <div className="model-picker-status" role="alert"><p className="error-text">{error}</p><Button command={false} size="small" variant="secondary" disabled={saving} onClick={() => retry(true)}>{t('Retry', 'Reintentar')}</Button></div>}
      <div id={browserId} hidden={!browsing}>
        <label className="model-search">
          <Search size={17} aria-hidden="true" />
          <input ref={search} type="search" aria-label={t('Search models', 'Buscar modelos')} placeholder={t(`Search ${providerNames[view]} models…`, `Buscar modelos de ${providerNames[view]}…`)} value={query} disabled={saving} onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="model-picker-columns">
          <nav className="model-provider-list" aria-label={t('Supported providers', 'Proveedores compatibles')}>
            {apiProviderId.options.map((id) => <button type="button" key={id} aria-pressed={view === id} disabled={saving} onClick={() => { if (id !== view) { setDraftKey(''); setDraftOptions({}); setSaveError(''); setView(id) } }}>
              <span className="model-provider-name"><ProviderLogo provider={id} decorative />{providerNames[id]}</span><small>{groupConnected(id) ? t('Connected', 'Conectado') : t('Not connected', 'Sin conectar')}</small>
            </button>)}
          </nav>
          <section className="model-results" aria-label={`${t('Models from', 'Modelos de')} ${providerNames[view]}`} aria-busy={waiting || saving}>
            {!available ? <><p>{t(`Connect ${providerNames[view]} to view its models.`, `Conecta ${providerNames[view]} para ver sus modelos.`)}</p><Button command={false} size="small" onClick={() => { setOpen(false); settings() }}>{t('Configure provider', 'Configurar proveedor')}</Button></>
              : <>
                {showLoading && <div role="status" aria-label={t('Loading models', 'Cargando modelos')}>
                  <div className="model-skeleton-list" aria-hidden="true">
                    {Array.from({ length: 6 }, (_, index) => <div className="model-skeleton-row" key={index}><span className="model-skeleton-line" /><span className="model-skeleton-line model-skeleton-detail" /></div>)}
                  </div>
                </div>}
                {!waiting && !error && !models.length && <p>{t('No models available.', 'No hay modelos disponibles.')}</p>}
                {!waiting && models.length > 0 && !results.length && <p role="status">{t('No models match your search.', 'Ningún modelo coincide con la búsqueda.')}</p>}
                {results.map((model) => <button type="button" className="model-option" key={modelKey(model)} disabled={saving} aria-pressed={selected === model} onClick={() => choose(model)}
                  onKeyDown={event => {
                    if (selected !== model || event.key !== 'Enter' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
                    event.preventDefault()
                    if (!event.repeat) void save()
                  }}>
                  <ProviderLogo provider={model.connection} decorative /><span>{model.name}{model.name !== model.id && <small>{model.id}</small>}{model.connection === 'chatgpt' && <small>ChatGPT</small>}</span>
                  {selected === model && <Check size={16} aria-hidden="true" />}
                </button>)}
              </>}
          </section>
        </div>
      </div>
      {saveError && <p className="error-text model-picker-status" role="alert">{saveError}</p>}
      {saving && <p className="model-picker-status muted" role="status">{t('Selecting model…', 'Seleccionando modelo…')}</p>}
      <div className="dialog-actions">
        <Button command={false} size="small" variant="ghost" disabled={saving} onClick={close}>{t('Cancel', 'Cancelar')}</Button>
        <Button command={false} size="small" defaultAction disabled={!canApply} onClick={() => void save()}>{t('Apply', 'Aplicar')}</Button>
      </div>
    </div>}
  </>
}
