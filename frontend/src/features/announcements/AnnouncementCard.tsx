import { Badge } from "@/components/ui";
import { formatDateTime } from "@/lib/date";
import type { Announcement } from "@/lib/types";

export function AnnouncementCard({ item }: { item: Announcement }) {
  return (
    <article className="h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-2 flex items-start justify-between gap-3">
        <h3 className="font-semibold leading-7">{item.title}</h3>
        {item.is_pinned && <Badge tone="brand">سنجاق‌شده</Badge>}
      </div>
      <p className="whitespace-pre-line text-sm leading-7 text-slate-700 dark:text-slate-300">{item.body}</p>
      <p className="mt-3 text-xs text-slate-500">
        {item.author_name} · {formatDateTime(item.publish_at)}
      </p>
    </article>
  );
}
