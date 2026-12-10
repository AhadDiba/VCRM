import { useQuery } from "@tanstack/react-query";

import { Badge } from "@/components/ui";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/digits";
import type { Delivery, DeliveryStatus, Project, UserRow } from "@/lib/types";
import type { Paginated } from "@/lib/api";

const TONES = { pending: "amber", confirmed: "green", rejected: "red" } as const;

export function DeliveryStatusBadge({ status, label }: { status: DeliveryStatus; label: string }) {
  return <Badge tone={TONES[status]}>{label}</Badge>;
}

export function formatQuantity(d: Pick<Delivery, "quantity" | "unit">): string {
  return `${formatNumber(Number(d.quantity))} ${d.unit}`;
}

/** تعداد کالاهایی که کاربر باید دریافتشان را تأیید کند. */
export function usePendingDeliveries(enabled = true) {
  return useQuery({
    queryKey: ["deliveries", "pending-count"],
    queryFn: () => api.get<{ count: number }>("deliveries/pending-count"),
    enabled,
    refetchInterval: 60_000,
  });
}

/** کاربران فعال برای انتخاب تحویل‌گیرنده (فقط مدیر). */
export function useActiveUsers(enabled = true) {
  return useQuery({
    queryKey: ["users", "all-active"],
    queryFn: () => api.get<Paginated<UserRow>>("users", { is_active: "true", page_size: 100 }),
    enabled,
  });
}

export function useProjects() {
  return useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("projects") });
}
