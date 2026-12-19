import { useState, useEffect, useRef, useMemo, useCallback, useId } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Search, Check, X, Loader2 } from 'lucide-react'
import './FormSelect.css'

const MOBILE_QUERY = '(max-width: 640px)'

export default function FormSelect({
  id,
  name,
  value = '',
  onChange,
  options = [],
  placeholder = 'Select an option',
  headerTitle,
  searchable,
  searchPlaceholder = 'Search...',
  onSearchChange,
  loading = false,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  totalCount,
  selectedOption: selectedOptionProp,
  allowClear = false,
  disabled = false,
  hasError = false,
  ariaInvalid,
  ariaRequired,
  ariaLabel,
  emptyText = 'No matches found'
}) {
  const reactId = useId()
  const listboxId = `${id || reactId}-listbox`
  const isAsync = typeof onSearchChange === 'function'
  const showSearch = isAsync || (searchable !== undefined ? Boolean(searchable) : options.length > 8)

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightedIdx, setHighlightedIdx] = useState(0)
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(MOBILE_QUERY).matches : false
  )
  const [panelStyle, setPanelStyle] = useState({})

  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const searchInputRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia(MOBILE_QUERY)
    const onChangeMq = (e) => setIsMobile(e.matches)
    mq.addEventListener('change', onChangeMq)
    return () => mq.removeEventListener('change', onChangeMq)
  }, [])

  const filteredOptions = useMemo(() => {
    if (isAsync) return options
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter(opt => {
      const hay = `${opt.label || ''} ${opt.sublabel || ''} ${opt.badge || ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [options, query, isAsync])

  const selectedOption = useMemo(() => {
    if (value === '' || value === null || value === undefined) return null
    const strVal = String(value)
    const fromList = options.find(opt => String(opt.value) === strVal)
    if (fromList) return fromList
    if (selectedOptionProp && String(selectedOptionProp.value) === strVal) {
      return selectedOptionProp
    }
    return null
  }, [options, value, selectedOptionProp])

  const updateDesktopPosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger || isMobile) return
    const rect = trigger.getBoundingClientRect()
    const viewportH = window.innerHeight
    const spaceBelow = viewportH - rect.bottom - 12
    const spaceAbove = rect.top - 12
    const desiredMax = 320
    const openUp = spaceBelow < 210 && spaceAbove > spaceBelow
    const maxHeight = Math.max(160, Math.min(desiredMax, openUp ? spaceAbove : spaceBelow))

    setPanelStyle({
      left: `${Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 220) - 8))}px`,
      width: `${Math.max(rect.width, 160)}px`,
      maxHeight: `${maxHeight}px`,
      ...(openUp
        ? { bottom: `${viewportH - rect.top + 6}px`, top: 'auto' }
        : { top: `${rect.bottom + 6}px`, bottom: 'auto' })
    })
  }, [isMobile])

  const closeMenu = useCallback(() => {
    setOpen(false)
    setQuery('')
    if (isAsync) onSearchChange('')
  }, [isAsync, onSearchChange])

  const openMenu = () => {
    if (disabled) return
    setOpen(true)
    const idx = filteredOptions.findIndex(opt => String(opt.value) === String(value))
    setHighlightedIdx(idx >= 0 ? idx : 0)
  }

  useEffect(() => {
    if (!open) return

    if (isMobile) {
      const prevOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => { document.body.style.overflow = prevOverflow }
    }

    updateDesktopPosition()
    const onResizeOrScroll = () => updateDesktopPosition()
    window.addEventListener('resize', onResizeOrScroll)
    window.addEventListener('scroll', onResizeOrScroll, true)
    return () => {
      window.removeEventListener('resize', onResizeOrScroll)
      window.removeEventListener('scroll', onResizeOrScroll, true)
    }
  }, [open, isMobile, updateDesktopPosition])

  // Focus search input on desktop only (avoid unexpected virtual keyboard pop on mobile)
  useEffect(() => {
    if (!open || isMobile || !showSearch) return
    const timer = requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(timer)
  }, [open, isMobile, showSearch])

  // Click outside + Escape
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e) => {
      if (triggerRef.current?.contains(e.target)) return
      if (panelRef.current?.contains(e.target)) return
      closeMenu()
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMenu()
        triggerRef.current?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, closeMenu])

  // Keep highlighted item visible during keyboard navigation
  useEffect(() => {
    if (!open || !listRef.current) return
    const el = listRef.current.querySelector(`[data-option-idx="${highlightedIdx}"]`)
    if (el) el.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx, open])

  const handleSelect = (opt) => {
    if (opt.disabled) return
    onChange?.(String(opt.value), opt)
    closeMenu()
    triggerRef.current?.focus({ preventScroll: true })
  }

  const handleSearchInput = (e) => {
    const val = e.target.value
    setQuery(val)
    setHighlightedIdx(0)
    if (isAsync) onSearchChange(val)
  }

  const clearSearch = () => {
    setQuery('')
    setHighlightedIdx(0)
    if (isAsync) onSearchChange('')
    searchInputRef.current?.focus({ preventScroll: true })
  }

  const handleKeyNav = (e) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        e.stopPropagation()
        openMenu()
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      e.stopPropagation()
      setHighlightedIdx(prev => Math.min(prev + 1, Math.max(filteredOptions.length - 1, 0)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      setHighlightedIdx(prev => Math.max(prev - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const opt = filteredOptions[highlightedIdx]
      if (opt && !opt.disabled) handleSelect(opt)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeMenu()
      triggerRef.current?.focus({ preventScroll: true })
    }
  }

  const portalContent = open ? createPortal(
    <>
      {isMobile && (
        <div
          className="mbs-select-backdrop"
          onClick={closeMenu}
          aria-hidden="true"
        />
      )}
      <div
        ref={panelRef}
        className={`mbs-select-panel ${isMobile ? 'is-mobile-sheet' : ''}`}
        style={isMobile ? undefined : panelStyle}
        role="dialog"
        aria-modal={isMobile ? 'true' : undefined}
        aria-label={headerTitle || ariaLabel || placeholder}
        onKeyDown={handleKeyNav}
      >
        <div className="mbs-select-sheet-handle" aria-hidden="true" />
        <div className="mbs-select-sheet-header">
          <span className="mbs-select-sheet-title">{headerTitle || ariaLabel || placeholder}</span>
          <button
            type="button"
            className="mbs-select-sheet-close"
            onClick={closeMenu}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {showSearch && (
          <div className="mbs-select-search-wrap">
            <Search size={15} className="mbs-select-search-icon" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={handleSearchInput}
              placeholder={searchPlaceholder}
              className="mbs-select-search"
              autoComplete="off"
              spellCheck="false"
            />
            {query && (
              <button
                type="button"
                className="mbs-select-search-clear"
                onClick={clearSearch}
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>
        )}

        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          className="mbs-select-list"
          aria-label={headerTitle || ariaLabel || placeholder}
        >
          {loading ? (
            <div className="mbs-select-state" role="status">
              <Loader2 size={16} className="mbs-select-spinner" />
              <span>Loading...</span>
            </div>
          ) : filteredOptions.length === 0 ? (
            <div className="mbs-select-state">{emptyText}</div>
          ) : (
            filteredOptions.map((opt, idx) => {
              const isSelected = String(opt.value) === String(value) && value !== ''
              const isHighlighted = idx === highlightedIdx
              return (
                <button
                  key={`${opt.value}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  data-option-idx={idx}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => handleSelect(opt)}
                  className={`mbs-select-option ${isSelected ? 'is-selected' : ''} ${isHighlighted ? 'is-highlighted' : ''}`}
                >
                  <span className="mbs-select-option-main">
                    <span className="mbs-select-option-label">{opt.label}</span>
                    {opt.sublabel && (
                      <span className="mbs-select-option-sub">{opt.sublabel}</span>
                    )}
                  </span>
                  <span className="mbs-select-option-right">
                    {opt.badge && <span className="mbs-select-badge">{opt.badge}</span>}
                    {isSelected && <Check size={16} strokeWidth={2.5} className="mbs-select-check" />}
                  </span>
                </button>
              )
            })
          )}
        </div>

        {(hasMore || (typeof totalCount === 'number' && totalCount > 0 && isAsync)) && (
          <div className="mbs-select-footer">
            <span>
              {typeof totalCount === 'number'
                ? `${options.length} of ${totalCount}`
                : `${options.length} shown`}
            </span>
            {hasMore && onLoadMore && (
              <button
                type="button"
                className="mbs-select-load-more"
                onClick={onLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? (
                  <>
                    <Loader2 size={13} className="mbs-select-spinner" />
                    <span>Loading...</span>
                  </>
                ) : (
                  'Load more'
                )}
              </button>
            )}
          </div>
        )}
      </div>
    </>,
    document.body
  ) : null

  return (
    <div className="mbs-select-root">
      <button
        ref={triggerRef}
        id={id}
        name={name}
        type="button"
        disabled={disabled}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={handleKeyNav}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-invalid={ariaInvalid}
        aria-required={ariaRequired}
        aria-label={ariaLabel}
        className={`mbs-select-trigger ${open ? 'is-open' : ''} ${hasError ? 'has-error' : ''}`}
      >
        <span className="mbs-select-value-wrap">
          {selectedOption ? (
            <>
              <span className="mbs-select-value">{selectedOption.label}</span>
              {selectedOption.sublabel && (
                <span className="mbs-select-subvalue">{selectedOption.sublabel}</span>
              )}
            </>
          ) : (
            <span className="mbs-select-placeholder">{placeholder}</span>
          )}
        </span>
        <span className="mbs-select-indicators">
          {allowClear && selectedOption && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              className="mbs-select-clear"
              aria-label="Clear selection"
              onClick={(e) => {
                e.stopPropagation()
                onChange?.('', null)
              }}
            >
              <X size={14} />
            </span>
          )}
          <ChevronDown size={17} className="mbs-select-chevron" aria-hidden="true" />
        </span>
      </button>
      {portalContent}
    </div>
  )
}
