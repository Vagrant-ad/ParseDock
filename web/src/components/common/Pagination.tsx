import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function Pagination({
  page,
  total,
  size,
  onChange,
}: {
  page: number;
  total: number;
  size: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="flex flex-wrap items-center gap-2.5 pager">
      <small className="muted">
        第 {page} / {pages} 页 · 共 {total} 条
      </small>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="ml-auto"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <ChevronLeftIcon />
        上一页
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
      >
        下一页
        <ChevronRightIcon />
      </Button>
    </div>
  );
}
