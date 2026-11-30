import { useState } from 'preact/hooks';
import {
  Archive,
  X,
  Download,
  FolderOpen,
  Trash2,
  Globe,
  Lock,
  Link2,
  Share2,
  Check,
  AlertTriangle
} from 'lucide-preact';
import { formatSavedExportDate } from '../utils/savedExports';

export function SavedExportsModal({
  isOpen,
  onClose,
  records = [],
  loading = false,
  onOpenExport,
  onDownloadExport,
  onDeleteExport,
  onCopyLink,
  onShareExport,
  firebaseConfigured = false,
  onSaveFirebaseConfig,
  onClearFirebaseConfig
}) {
  const [configText, setConfigText] = useState('');
  const [configMessage, setConfigMessage] = useState(null); // { type: 'success'|'error', text }

  if (!isOpen) return null;

  const handleDelete = (record) => {
    if (confirm(`Delete saved export "${record.name}"? This cannot be undone.`)) {
      if (onDeleteExport) onDeleteExport(record);
    }
  };

  const handleSaveConfig = async () => {
    setConfigMessage(null);
    if (!onSaveFirebaseConfig) return;
    const result = await onSaveFirebaseConfig(configText);
    if (result && result.ok) {
      setConfigMessage({ type: 'success', text: 'Firebase config saved on this device. Public sharing is ready to try.' });
      setConfigText('');
    } else {
      setConfigMessage({ type: 'error', text: (result && result.error) || 'Invalid config — paste JSON with apiKey and projectId.' });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-4 bg-black/75 backdrop-blur-sm select-none animate-in fade-in duration-200">
      <div
        className="w-full h-full md:h-auto md:max-h-[92vh] md:max-w-2xl bg-[#0d0f14]/95 md:border border-white/[0.08] md:rounded-[14px] shadow-[0_20px_60px_rgba(255,47,58,0.14)] flex flex-col text-white overflow-hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-white/[0.02] border-b border-white/[0.08] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[8px] bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-[#ffb347]">
              <Archive className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-semibold text-sm text-white tracking-wide">Saved exports</h2>
              <p className="text-[11px] text-[#9c9c9d]">
                Every export is kept here so you can reopen and edit it later
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="close-saved-exports-btn"
            onClick={onClose}
            className="p-1.5 rounded-full text-[#9c9c9d] hover:text-white hover:bg-white/[0.06] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 custom-scrollbar text-xs">
          <div data-testid="saved-exports-list">
          {loading ? (
            <div data-testid="saved-exports-loading" className="text-center py-8 text-xs text-[#9c9c9d]">
              Loading saved exports…
            </div>
          ) : records.length === 0 ? (
            <div
              data-testid="saved-exports-empty"
              className="text-center py-8 text-xs text-[#9c9c9d] bg-white/[0.01] rounded-xl border border-dashed border-white/[0.08] space-y-1"
            >
              <div className="font-semibold text-white/90 text-sm">No saved exports yet</div>
              <div>Export any timetable page and it will be saved here automatically — local by default, public if you choose so.</div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {records.map((record) => {
                const isPublic = record.visibility === 'public';
                const shared = !!record.sharedId;
                return (
                  <div
                    key={record.id}
                    data-testid={`saved-export-row-${record.id}`}
                    className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate" title={record.name}>
                          {record.name}
                        </div>
                        <div className="text-[11px] text-[#9c9c9d] mt-0.5">
                          {formatSavedExportDate(record.createdAt)}
                          {record.scope ? ` • ${record.scope}` : ''}
                          {` • ${record.pageCount || 1} ${(record.pageCount || 1) === 1 ? 'page' : 'pages'}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] uppercase tracking-wider font-mono font-bold px-1.5 py-0.5 rounded bg-white/[0.06] text-white/80 border border-white/[0.08]">
                          {record.format === 'canva' ? 'PPTX' : record.format.toUpperCase()}
                        </span>
                        {isPublic ? (
                          <span
                            data-testid={`saved-export-visibility-${record.id}`}
                            className="text-[10px] uppercase tracking-wider font-mono font-bold px-1.5 py-0.5 rounded bg-[#ffb347]/15 text-[#ffb347] border border-[#ffb347]/40 flex items-center gap-1"
                            title="Public — anyone with the link can view and edit"
                          >
                            <Globe className="w-3 h-3" />
                            {shared ? 'Public' : 'Public · not shared yet'}
                          </span>
                        ) : (
                          <span
                            data-testid={`saved-export-visibility-${record.id}`}
                            className="text-[10px] uppercase tracking-wider font-mono font-bold px-1.5 py-0.5 rounded bg-[#90f0e0]/10 text-[#90f0e0] border border-[#90f0e0]/30 flex items-center gap-1"
                            title="Local only — stored in this browser"
                          >
                            <Lock className="w-3 h-3" />
                            Local
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-2 flex-wrap">
                      <button
                        type="button"
                        data-testid={`saved-export-open-${record.id}`}
                        onClick={() => onOpenExport && onOpenExport(record)}
                        className="px-2.5 py-1.5 rounded-full bg-[var(--gold)]/20 hover:bg-[var(--gold)]/30 border border-[var(--gold)]/50 text-[11px] font-semibold text-[var(--gold)] transition flex items-center gap-1.5"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        Open in editor
                      </button>
                      <button
                        type="button"
                        data-testid={`saved-export-download-${record.id}`}
                        onClick={() => onDownloadExport && onDownloadExport(record)}
                        className="px-2.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-medium text-white/90 transition flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download again
                      </button>
                      {isPublic && shared && (
                        <button
                          type="button"
                          data-testid={`saved-export-copy-link-${record.id}`}
                          onClick={() => onCopyLink && onCopyLink(record)}
                          className="px-2.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-medium text-white/90 transition flex items-center gap-1.5"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          Copy link
                        </button>
                      )}
                      {isPublic && !shared && (
                        <button
                          type="button"
                          data-testid={`saved-export-share-${record.id}`}
                          onClick={() => onShareExport && onShareExport(record)}
                          className="px-2.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-medium text-[#ffb347] transition flex items-center gap-1.5"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          Share now
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`saved-export-delete-${record.id}`}
                        onClick={() => handleDelete(record)}
                        className="px-2.5 py-1.5 rounded-full bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-medium text-rose-300 transition flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          </div>

          {/* Public sharing setup */}
          <div className="p-3.5 rounded-xl bg-[var(--surface-2)]/50 border border-[var(--border)] space-y-2">
            <div className="flex items-center gap-2 font-semibold text-xs text-[var(--text)]">
              <Globe className="w-4 h-4 text-[var(--gold)] shrink-0" />
              <span>Public sharing setup</span>
            </div>
            {firebaseConfigured ? (
              <div className="space-y-2">
                <div
                  data-testid="firebase-configured-note"
                  className="text-[11px] text-[#90f0e0] flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>Public sharing is set up — the Public option in Export will create a share link.</span>
                </div>
                <button
                  type="button"
                  data-testid="firebase-config-clear-btn"
                  onClick={() => {
                    if (onClearFirebaseConfig) onClearFirebaseConfig();
                    setConfigMessage(null);
                  }}
                  className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-medium text-[var(--muted)] hover:text-white transition"
                >
                  Remove Firebase config
                </button>
                <p className="text-[10px] text-[var(--muted)]">
                  For links to work for other people too, the same config must be bundled in the deployed app — see docs/firebase-sharing-setup.md (Way A).
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                  Public exports are stored in Firebase Firestore (free tier, no card). Paste your Firebase web config JSON here to try it on this device. Full steps: docs/firebase-sharing-setup.md
                </p>
                <textarea
                  data-testid="firebase-config-input"
                  value={configText}
                  onInput={(e) => setConfigText(e.target.value)}
                  placeholder='{"apiKey": "...", "projectId": "..."}'
                  rows={2}
                  className="input-field w-full text-xs font-mono resize-y"
                />
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    data-testid="firebase-config-save-btn"
                    onClick={handleSaveConfig}
                    className="btn-keycap px-3 py-1.5 text-xs font-semibold"
                  >
                    Save config
                  </button>
                  {configMessage && (
                    <span
                      data-testid="firebase-config-message"
                      className={`text-[11px] flex items-center gap-1 ${configMessage.type === 'success' ? 'text-[#90f0e0]' : 'text-rose-300'}`}
                    >
                      {configMessage.type === 'error' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                      {configMessage.text}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
