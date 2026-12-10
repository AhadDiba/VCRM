import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import type { ChatMessage, ChatMessagesPage } from "@/lib/types";

/**
 * اتصال لحظه‌ای /ws/ برای رویدادهای گفتگو. اگر قطع شود، با تأخیر فزاینده دوباره وصل می‌شود و
 * در این مدت کوئری‌ها با پرس‌وجوی دوره‌ای (refetchInterval) به‌روز می‌مانند.
 */
const RealtimeContext = createContext<{ connected: boolean }>({ connected: false });

export const useRealtime = () => useContext(RealtimeContext);

type ServerEvent =
  | { type: "message.created"; conversation_id: number; message: ChatMessage }
  | { type: "conversation.updated" | "conversation.read"; conversation_id: number }
  | { type: "delivery.updated"; delivery_id: number }
  | { type: "payment.updated" }
  | { type: "pong" };

export function appendMessage(qc: QueryClient, message: ChatMessage) {
  qc.setQueryData<ChatMessagesPage>(["chat", "messages", message.conversation_id], (page) => {
    if (!page || page.results.some((m) => m.id === message.id)) return page;
    return { ...page, results: [...page.results, message] };
  });
}

function handle(qc: QueryClient, event: ServerEvent) {
  if (event.type === "pong") return;
  if (event.type === "delivery.updated") {
    qc.invalidateQueries({ queryKey: ["deliveries"] });
    return;
  }
  if (event.type === "payment.updated") {
    qc.invalidateQueries({ queryKey: ["payments"] });
    return;
  }
  if (event.type === "message.created") appendMessage(qc, event.message);
  if (event.type === "conversation.updated") qc.invalidateQueries({ queryKey: ["chat", "room", event.conversation_id] });
  qc.invalidateQueries({ queryKey: ["chat", "conversations"] });
  qc.invalidateQueries({ queryKey: ["chat", "unread"] });
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let stopped = false;

    const connect = () => {
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${scheme}://${window.location.host}/ws/`);
      socket.onopen = () => {
        retry = 0;
        setConnected(true);
        // پس از وصل شدن دوباره، چیزهایی که در زمان قطعی از دست رفته‌اند دوباره خوانده می‌شوند
        qc.invalidateQueries({ queryKey: ["chat"] });
        qc.invalidateQueries({ queryKey: ["deliveries"] });
        qc.invalidateQueries({ queryKey: ["payments"] });
        ping = setInterval(() => socket?.readyState === WebSocket.OPEN && socket.send('{"type":"ping"}'), 25_000);
      };
      socket.onmessage = (e) => {
        try {
          handle(qc, JSON.parse(e.data) as ServerEvent);
        } catch {
          /* رویداد نامعتبر نادیده گرفته می‌شود */
        }
      };
      socket.onclose = (e) => {
        setConnected(false);
        clearInterval(ping);
        // 4401: وارد نشده — تلاش دوباره بی‌فایده است
        if (stopped || e.code === 4401 || e.code === 4403) return;
        retry += 1;
        timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(retry, 5)));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(ping);
      socket?.close();
    };
  }, [qc]);

  return <RealtimeContext.Provider value={{ connected }}>{children}</RealtimeContext.Provider>;
}
