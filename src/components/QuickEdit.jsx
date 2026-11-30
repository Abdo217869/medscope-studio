import { useState, useEffect, useRef } from 'preact/hooks';
import { Pencil, X } from 'lucide-preact';

/**
 * QuickEditable — one piece of text on the printed page.
 *
 * When quick-edit mode is off it renders the text exactly as before (same
 * element, same style). When it is on, the text gets a dashed gold outline
 * on hover and a click swaps it for an input carrying the same font, size,
 * colour and alignment, so editing never changes the printed look.
 * Enter or blur commits (through onCommit, which App routes into the same
 * setSchedule / handleThemeChange path the Edit menu uses); Escape cancels.
 */
export function QuickEditable({
  enabled,
  value,
  onCommit,
  style,
  className,
  ariaLabel,
  testId,
  dataRole,
  // Display-only wrappers (e.g. the parentheses around a topic line):
  // shown in the span, but not part of the editable value.
  prefix = '',
  suffix = ''
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef(null);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  // The backing value changed underneath us (e.g. another edit) — resync.
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  if (!enabled) {
    return (
      <span className={className} style={style} data-testid={testId} data-role={dataRole}>
        {prefix}{value}{suffix}
      </span>
    );
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        value={draft}
        aria-label={ariaLabel || 'Edit text'}
        data-testid="quick-edit-input"
        data-role={dataRole}
        className="qe-input"
        style={style}
        // onInput, not onChange: in Preact, onChange on a text input fires
        // the native `change` event (blur time), so the draft would still
        // hold the old text when Enter blurs the field to commit.
        onInput={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setEditing(false);
          if (draft !== value) onCommit(draft);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            inputRef.current?.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setDraft(value);
            setEditing(false);
          }
        }}
        onClick={(e) => e.stopPropagation()}
      />
    );
  }

  return (
    <span
      className={`qe-editable ${className || ''}`}
      style={style}
      role="button"
      tabIndex={0}
      title="Click to edit"
      aria-label={ariaLabel || 'Click to edit this text'}
      data-testid={testId}
      data-role={dataRole}
      onClick={(e) => {
        e.stopPropagation();
        setDraft(value);
        setEditing(true);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          setDraft(value);
          setEditing(true);
        }
      }}
    >
      {prefix}{value}{suffix}
    </span>
  );
}

/**
 * QuickEditFab — the floating button that toggles quick-edit mode, plus the
 * hint pill shown while the mode is on. It lives inside the LivePreview
 * container (bottom-right of the preview area, above the zoom toolbar on
 * mobile), never inside the .schedule-page element, so it can never be
 * captured by an export.
 */
export function QuickEditFab({ enabled, onToggle }) {
  return (
    <>
      {enabled && (
        <div
          data-testid="quick-edit-hint"
          className="absolute bottom-[104px] right-4 md:bottom-[76px] md:right-4 z-30 pointer-events-none"
        >
          <div className="px-3 py-1.5 rounded-full bg-[#0d0f14]/90 border border-[#e0c274]/50 backdrop-blur-xl shadow-2xl text-[11px] text-[#e0c274] font-medium whitespace-nowrap">
            Quick edit on — click any text to change it • Esc to exit
          </div>
        </div>
      )}
      <button
        type="button"
        data-testid="quick-edit-fab"
        onClick={onToggle}
        aria-pressed={enabled}
        aria-label={enabled ? 'Exit quick edit' : 'Quick edit: tap any text on the page to change it'}
        title={enabled ? 'Exit quick edit (Alt+Q)' : 'Quick edit (Alt+Q)'}
        className={`absolute bottom-20 right-4 md:bottom-4 md:right-4 z-30 w-14 h-14 rounded-full flex items-center justify-center shadow-2xl transition-all active:scale-95 ${
          enabled
            ? 'bg-[#e0c274] text-[#041f4b] border-2 border-[#fff3c4]'
            : 'bg-[#0d0f14]/90 text-[#e0c274] border border-[#e0c274]/60 backdrop-blur-xl hover:bg-[#e0c274] hover:text-[#041f4b]'
        }`}
      >
        {enabled ? <X className="w-6 h-6" /> : <Pencil className="w-6 h-6" />}
      </button>
    </>
  );
}
