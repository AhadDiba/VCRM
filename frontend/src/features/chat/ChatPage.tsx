import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { useAuth } from "@/app/auth";
import { appendMessage, useRealtime } from "@/app/realtime";
import { Button, ConfirmModal, EmptyState, ErrorState, Field, Input, Modal, Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { Avatar } from "@/features/tasks/shared";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatRelative } from "@/lib/date";
import { toFaDigits } from "@/lib/digits";
import type { ChatContact, ChatConversation, ChatMessage, ChatMessagesPage, ChatRoomDetail } from "@/lib/types";

interface ConversationList {
  results: ChatConversation[];
  can_manage: boolean;
}

export function useConversations() {
  const { connected } = useRealtime();
  return useQuery({
    queryKey: ["chat", "conversations"],
    queryFn: () => api.get<ConversationList>("chat/conversations"),
    refetchInterval: connected ? false : 15_000,
  });
}

export function useChatUnread(enabled: boolean) {
  const { connected } = useRealtime();
  return useQuery({
    queryKey: ["chat", "unread"],
    queryFn: () => api.get<{ unread: number }>("chat/unread"),
    enabled,
    refetchInterval: connected ? false : 20_000,
  });
}

export function ChatPage() {
  const { id } = useParams();
  const conversations = useConversations();
  const [dialog, setDialog] = useState<"room" | "direct" | null>(null);
  const activeId = id ? Number(id) : null;
  const canManage = conversations.data?.can_manage ?? false;

  return (
    <div className="flex h-full overflow-hidden">
      <aside
        className={cn(
          "w-full shrink-0 flex-col border-slate-200 bg-white md:flex md:w-80 md:border-e dark:border-slate-800 dark:bg-slate-900",
          activeId ? "hidden" : "flex",
        )}
        aria-label="فهرست گفتگوها"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-4 dark:border-slate-800">
          <h1 className="text-lg font-bold">پیام‌ها</h1>
          <div className="flex gap-1.5">
            {canManage && <Button size="sm" onClick={() => setDialog("room")}>اتاق جدید</Button>}
            <Button size="sm" variant="secondary" onClick={() => setDialog("direct")}>
              {canManage ? "پیام خصوصی" : "پیام به مدیر"}
            </Button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {conversations.isLoading && <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>}
          {conversations.error && <ErrorState message={errorMessage(conversations.error)} onRetry={() => conversations.refetch()} />}
          {conversations.data?.results.length === 0 && (
            <EmptyState
              title="هنوز گفتگویی ندارید"
              description={canManage ? "یک اتاق بسازید یا به یکی از کاربران پیام خصوصی بدهید." : "برای پرسش از مدیر، «پیام به مدیر» را بزنید."}
            />
          )}
          <ul>
            {conversations.data?.results.map((c) => (
              <li key={c.id}>
                <Link
                  to={`/chat/${c.id}`}
                  className={cn(
                    "flex items-center gap-3 border-b border-slate-100 px-4 py-3 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50",
                    c.id === activeId && "bg-brand-50 dark:bg-brand-500/10",
                  )}
                >
                  <ConversationIcon conv={c} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={cn("truncate text-sm", c.unread ? "font-bold" : "font-medium")}>{c.title}</span>
                      {c.last_message_at && <span className="shrink-0 text-xs text-slate-400">{formatRelative(c.last_message_at)}</span>}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-slate-500">
                        {c.last_message?.body ?? (c.kind === "room" ? `${toFaDigits(c.member_count)} عضو` : "گفتگوی خصوصی")}
                      </span>
                      {c.unread > 0 && (
                        <span className="min-w-5 shrink-0 rounded-full bg-brand-600 px-1.5 text-center text-xs font-medium leading-5 text-white" aria-label={`${toFaDigits(c.unread)} پیام خوانده‌نشده`}>
                          {toFaDigits(c.unread)}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <section className={cn("min-w-0 flex-1 flex-col bg-slate-50 dark:bg-slate-950", activeId ? "flex" : "hidden md:flex")}>
        {activeId ? (
          <ConversationView key={activeId} id={activeId} conv={conversations.data?.results.find((c) => c.id === activeId)} />
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState title="یک گفتگو را انتخاب کنید" />
          </div>
        )}
      </section>

      {dialog === "room" && <RoomFormModal onClose={() => setDialog(null)} />}
      {dialog === "direct" && <DirectPicker admin={canManage} onClose={() => setDialog(null)} />}
    </div>
  );
}

function ConversationIcon({ conv }: { conv: ChatConversation }) {
  if (conv.kind === "direct" && conv.other_user) return <Avatar person={conv.other_user} size="md" />;
  return (
    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200" aria-hidden>
      #
    </span>
  );
}

/* ------------------------------------------------------------------ گفتگوی باز */

function ConversationView({ id, conv }: { id: number; conv?: ChatConversation }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const { connected } = useRealtime();
  const [managing, setManaging] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const messages = useQuery({
    queryKey: ["chat", "messages", id],
    queryFn: () => api.get<ChatMessagesPage>(`chat/conversations/${id}/messages`),
    refetchInterval: connected ? false : 8_000,
  });
  const results = messages.data?.results;
  const lastId = results?.at(-1)?.id;

  // پیام‌های تازه هنگام باز بودن گفتگو خوانده‌شده حساب می‌شوند
  useEffect(() => {
    if (!lastId || !conv?.unread) return;
    api.post(`chat/conversations/${id}/read`).then(() => {
      qc.invalidateQueries({ queryKey: ["chat", "conversations"] });
      qc.invalidateQueries({ queryKey: ["chat", "unread"] });
    }).catch(() => undefined);
  }, [id, lastId, conv?.unread, qc]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [results?.length]);

  async function loadOlder() {
    if (!results?.length) return;
    const el = listRef.current;
    const before = el?.scrollHeight ?? 0;
    setLoadingOlder(true);
    stickToBottom.current = false;
    try {
      const older = await api.get<ChatMessagesPage>(`chat/conversations/${id}/messages`, { before: results[0].id });
      qc.setQueryData<ChatMessagesPage>(["chat", "messages", id], (page) =>
        page ? { results: [...older.results, ...page.results], has_more: older.has_more } : page,
      );
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - before;
      });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoadingOlder(false);
    }
  }

  const groups = useMemo(() => {
    const out: { day: string; items: ChatMessage[] }[] = [];
    for (const m of results ?? []) {
      const day = formatDate(m.created_at);
      if (out.at(-1)?.day !== day) out.push({ day, items: [] });
      out.at(-1)!.items.push(m);
    }
    return out;
  }, [results]);

  return (
    <>
      <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <Link to="/chat" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 md:hidden dark:hover:bg-slate-800" aria-label="بازگشت به فهرست">
          →
        </Link>
        {conv && <ConversationIcon conv={conv} />}
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{conv?.title ?? "…"}</h2>
          {conv?.kind === "room" && <p className="text-xs text-slate-500">{toFaDigits(conv.member_count)} عضو</p>}
        </div>
        {conv?.can_manage && <Button size="sm" variant="secondary" onClick={() => setManaging(true)}>مدیریت اتاق</Button>}
      </header>

      <div
        ref={listRef}
        className="flex-1 overflow-y-auto px-4 py-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        aria-live="polite"
      >
        {messages.isLoading && <Skeleton className="h-40" />}
        {messages.error && <ErrorState message={errorMessage(messages.error)} onRetry={() => messages.refetch()} />}
        {messages.data?.has_more && (
          <div className="mb-4 text-center">
            <Button size="sm" variant="ghost" loading={loadingOlder} onClick={loadOlder}>پیام‌های قدیمی‌تر</Button>
          </div>
        )}
        {results?.length === 0 && <EmptyState title="هنوز پیامی نیست" description="اولین پیام را بفرستید." />}
        {groups.map((g) => (
          <div key={g.day}>
            <div className="my-3 text-center">
              <span className="rounded-full bg-slate-200 px-3 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-400">{g.day}</span>
            </div>
            <ul className="space-y-2">
              {g.items.map((m, i) => {
                const mine = m.sender.id === me?.id;
                const showName = !mine && conv?.kind === "room" && g.items[i - 1]?.sender.id !== m.sender.id;
                return (
                  <li key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[80%] rounded-2xl px-3.5 py-2 text-sm leading-7 shadow-sm",
                        mine ? "rounded-ee-sm bg-brand-600 text-white" : "rounded-es-sm bg-white dark:bg-slate-800",
                      )}
                    >
                      {showName && <p className="text-xs font-semibold text-brand-600 dark:text-brand-100">{m.sender.full_name}</p>}
                      <p className="whitespace-pre-wrap break-words" dir="auto">{m.body}</p>
                      <p className={cn("mt-0.5 text-left text-[11px]", mine ? "text-white/70" : "text-slate-400")}>
                        {toFaDigits(new Date(m.created_at).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" }))}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      <Composer
        conversationId={id}
        disabled={conv?.kind === "direct" && conv.other_user?.is_active === false}
        onSent={() => {
          stickToBottom.current = true;
        }}
      />
      {managing && conv && <RoomFormModal room={conv} onClose={() => setManaging(false)} />}
    </>
  );
}

function Composer({ conversationId, disabled, onSent }: { conversationId: number; disabled: boolean; onSent: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState("");
  const send = useMutation({
    mutationFn: (text: string) => api.post<ChatMessage>(`chat/conversations/${conversationId}/messages`, { body: text }),
    onSuccess: (msg) => {
      onSent();
      appendMessage(qc, msg);
      qc.invalidateQueries({ queryKey: ["chat", "conversations"] });
    },
    onError: (err, text) => {
      setBody(text);
      toast.error(errorMessage(err));
    },
  });

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const text = body.trim();
    if (!text || send.isPending) return;
    setBody("");
    send.mutate(text);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  if (disabled) {
    return <p className="border-t border-slate-200 bg-white p-4 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">این کاربر غیرفعال است.</p>;
  }
  return (
    <form onSubmit={submit} className="flex items-end gap-2 border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
        maxLength={4000}
        placeholder="پیام خود را بنویسید…"
        title="Enter برای ارسال، Shift+Enter برای خط جدید"
        aria-label="متن پیام"
        dir={body ? "auto" : "rtl"}
        className="max-h-40 min-h-10 flex-1 resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900"
      />
      <Button type="submit" disabled={!body.trim()} loading={send.isPending}>ارسال</Button>
    </form>
  );
}

/* ------------------------------------------------------------------ انتخاب افراد */

function useContacts() {
  return useQuery({ queryKey: ["chat", "contacts"], queryFn: () => api.get<ChatContact[]>("chat/contacts") });
}

function PeopleList({
  people, selected, onToggle, single,
}: { people: ChatContact[]; selected: Set<number>; onToggle: (id: number) => void; single?: boolean }) {
  const [q, setQ] = useState("");
  const filtered = people.filter((p) => !q || p.full_name.includes(q) || p.username.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-2">
      <Input placeholder="جستجوی نام یا نام کاربری…" aria-label="جستجوی کاربر" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="max-h-72 space-y-0.5 overflow-y-auto rounded-lg border border-slate-200 p-1 dark:border-slate-800">
        {filtered.length === 0 && <li className="p-3 text-center text-sm text-slate-500">کسی پیدا نشد.</li>}
        {filtered.map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800">
              <input
                type={single ? "radio" : "checkbox"}
                name="people"
                className="size-4 accent-brand-600"
                checked={selected.has(p.id)}
                onChange={() => onToggle(p.id)}
              />
              <Avatar person={p} />
              <span className="text-sm">{p.full_name}</span>
              <span className="text-xs text-slate-400" dir="ltr">{p.username}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DirectPicker({ admin, onClose }: { admin: boolean; onClose: () => void }) {
  const contacts = useContacts();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [selected, setSelected] = useState<number | null>(null);
  const open = useMutation({
    mutationFn: (userId: number) => api.post<ChatConversation>("chat/direct", { user_id: userId }),
    onSuccess: (conv) => {
      qc.invalidateQueries({ queryKey: ["chat", "conversations"] });
      onClose();
      navigate(`/chat/${conv.id}`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Modal
      open
      title={admin ? "پیام خصوصی" : "پیام به مدیر"}
      onClose={onClose}
      footer={
        <>
          <Button disabled={selected === null} loading={open.isPending} onClick={() => selected !== null && open.mutate(selected)}>شروع گفتگو</Button>
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
        </>
      }
    >
      {contacts.isLoading && <Skeleton className="h-40" />}
      {contacts.data && (
        <PeopleList people={contacts.data} single selected={new Set(selected === null ? [] : [selected])} onToggle={setSelected} />
      )}
    </Modal>
  );
}

function RoomFormModal({ room, onClose }: { room?: ChatConversation; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const contacts = useContacts();
  const { me } = useAuth();
  const detail = useQuery({
    queryKey: ["chat", "room", room?.id],
    queryFn: () => api.get<ChatRoomDetail>(`chat/rooms/${room!.id}`),
    enabled: !!room,
  });
  const [title, setTitle] = useState(room?.title ?? "");
  const [selected, setSelected] = useState<Set<number> | null>(room ? null : new Set());
  const [error, setError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);

  const current = useMemo(() => new Set((detail.data?.members ?? []).map((m) => m.id)), [detail.data]);
  const chosen = selected ?? current;

  const save = useMutation({
    mutationFn: async () => {
      if (!room) return api.post<ChatConversation>("chat/rooms", { title, member_ids: [...chosen] });
      const add = [...chosen].filter((x) => !current.has(x));
      const remove = [...current].filter((x) => !chosen.has(x) && x !== me?.id);
      await api.patch(`chat/rooms/${room.id}`, { title, add_member_ids: add, remove_member_ids: remove });
      return room;
    },
    onSuccess: (conv) => {
      toast.success(room ? "اتاق به‌روز شد." : "اتاق ساخته شد.");
      qc.invalidateQueries({ queryKey: ["chat"] });
      onClose();
      if (!room) navigate(`/chat/${conv.id}`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const archive = useMutation({
    mutationFn: () => api.delete(`chat/rooms/${room!.id}`),
    onSuccess: () => {
      toast.success("اتاق بایگانی شد.");
      qc.invalidateQueries({ queryKey: ["chat"] });
      onClose();
      navigate("/chat");
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const people = (contacts.data ?? []).filter((p) => p.id !== me?.id);

  return (
    <Modal
      open
      size="lg"
      title={room ? "مدیریت اتاق" : "اتاق جدید"}
      onClose={onClose}
      footer={
        <>
          <Button
            loading={save.isPending}
            onClick={() => {
              if (!title.trim()) return setError("نام اتاق الزامی است.");
              setError(null);
              save.mutate();
            }}
          >
            ذخیره
          </Button>
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
          {room && <Button variant="ghost" className="ms-auto text-red-600" onClick={() => setArchiving(true)}>بایگانی اتاق</Button>}
        </>
      }
    >
      <div className="space-y-4">
        <Field label="نام اتاق" error={error ?? undefined}>
          {(id) => <Input id={id} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700 dark:text-slate-300">
            اعضا ({toFaDigits(chosen.size)} نفر انتخاب شده؛ شما خودکار عضو هستید)
          </p>
          {(contacts.isLoading || (room && detail.isLoading)) && <Skeleton className="h-40" />}
          {contacts.data && (!room || detail.data) && (
            <PeopleList
              people={people}
              selected={chosen}
              onToggle={(uid) => {
                const next = new Set(chosen);
                if (next.has(uid)) next.delete(uid);
                else next.add(uid);
                setSelected(next);
              }}
            />
          )}
        </div>
      </div>
      <ConfirmModal
        open={archiving}
        title="بایگانی اتاق"
        message="اتاق از فهرست همه اعضا حذف می‌شود. ادامه می‌دهید؟"
        confirmLabel="بایگانی"
        danger
        loading={archive.isPending}
        onConfirm={() => archive.mutate()}
        onClose={() => setArchiving(false)}
      />
    </Modal>
  );
}
