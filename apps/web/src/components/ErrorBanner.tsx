export function ErrorBanner({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-board-red/30 bg-board-red/10 px-4 py-3.5 text-sm text-board-red">
      <span>{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="btn-danger rounded-md px-3.5 py-1.5 text-xs font-semibold tracking-[0.12em] uppercase"
        >
          Retry
        </button>
      )}
    </div>
  );
}
