"use client";

export function AdminLoadingOverlay({
  show,
  label = "Загрузка…",
}: {
  show: boolean;
  label?: string;
}) {
  if (!show) return null;
  return (
    <div className="admin-loading-overlay" role="status" aria-live="polite" aria-busy="true">
      <div className="admin-loading-overlay__pill">
        <span className="admin-spinner" aria-hidden />
        <span>{label}</span>
      </div>
    </div>
  );
}
