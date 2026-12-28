"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

type AdminPaginationProps = {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
};

function pageNumbers(current: number, totalPages: number): Array<number | "dots"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | "dots"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) pages.push("dots");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < totalPages - 1) pages.push("dots");
  pages.push(totalPages);
  return pages;
}

export function AdminPagination({ page, pageSize, total, onPageChange }: AdminPaginationProps) {
  const totalPages = Math.ceil(total / pageSize);
  if (totalPages <= 1) return null;

  const safePage = Math.min(Math.max(1, page), totalPages);
  const from = (safePage - 1) * pageSize + 1;
  const to = Math.min(total, safePage * pageSize);
  const items = pageNumbers(safePage, totalPages);

  return (
    <nav className="admin-pagination" aria-label="Страницы">
      <span className="admin-pagination__info mono">
        {from}–{to} из {total}
      </span>
      <div className="admin-pagination__controls">
        <button
          type="button"
          className="admin-pagination__btn"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Предыдущая страница"
        >
          <ChevronLeft size={15} strokeWidth={1.75} aria-hidden />
        </button>
        {items.map((item, idx) =>
          item === "dots" ? (
            <span key={`dots-${idx}`} className="admin-pagination__dots" aria-hidden>
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              className={`admin-pagination__btn${item === safePage ? " is-active" : ""}`}
              aria-current={item === safePage ? "page" : undefined}
              onClick={() => onPageChange(item)}
            >
              {item}
            </button>
          ),
        )}
        <button
          type="button"
          className="admin-pagination__btn"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Следующая страница"
        >
          <ChevronRight size={15} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
    </nav>
  );
}
