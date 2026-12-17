/** What the editor has to tell the person about the work it keeps in this browser. */
export type StorageNoticeState =
  | { kind: 'restored'; fileName: string; edits: number }
  | { kind: 'unavailable' }
  /** Something kept earlier could not be used, so it was thrown away. */
  | { kind: 'discarded'; message: string }
  /** Keeping the current work failed (the browser is full, or refused). */
  | { kind: 'problem'; message: string };

interface StorageNoticeProps {
  notice: StorageNoticeState;
  onStartFresh: () => void;
  onDismiss: () => void;
}

const buttonClass = 'rounded border border-current px-2 py-0.5 text-xs hover:bg-black/5 dark:hover:bg-white/10';

export function StorageNotice({ notice, onStartFresh, onDismiss }: StorageNoticeProps) {
  const tone =
    notice.kind === 'restored'
      ? 'bg-sky-50 text-sky-900 dark:bg-sky-950 dark:text-sky-100'
      : 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100';
  return (
    <div role="status" className={`flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-1.5 text-xs dark:border-slate-700 ${tone}`} data-testid="storage-notice" data-kind={notice.kind}>
      <span>
        {notice.kind === 'restored' && (
          <>
            Restored <strong data-testid="storage-restored-name">{notice.fileName}</strong> from your last visit
            {notice.edits > 0 ? ` with ${notice.edits} edit${notice.edits === 1 ? '' : 's'}` : ''}. It is kept in this browser only, on this device.
          </>
        )}
        {notice.kind === 'unavailable' && 'This browser is not letting the editor keep anything (a private window, or storage is turned off), so edits and opened fonts are not kept between visits. Download the sidecar to keep your edits.'}
        {(notice.kind === 'discarded' || notice.kind === 'problem') && notice.message}
      </span>
      {notice.kind === 'restored' && (
        <button type="button" className={buttonClass} onClick={onStartFresh} title="Forget the restored page and its edits, and open the example" data-testid="storage-start-fresh">
          Start fresh
        </button>
      )}
      <button type="button" className={`${buttonClass} ml-auto`} onClick={onDismiss} aria-label="Dismiss this message" data-testid="storage-dismiss">
        ✕
      </button>
    </div>
  );
}
