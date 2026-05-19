"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { sendChat } from "@/lib/api";
import { fmtTime, fmtUSD } from "@/lib/format";
import type { ChatResponse } from "@/types/api";

type Role = "user" | "assistant" | "system";

interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  at: number;
  actions?: ChatResponse;
}

interface ChatPanelProps {
  onMutate: () => void;
  collapsed: boolean;
  onToggle: () => void;
}

const STARTERS = [
  "How am I doing?",
  "Buy 5 shares of NVDA",
  "What's my best position?",
  "Add PLTR to my watchlist",
];

let _uid = 0;
const uid = () => `m_${Date.now()}_${++_uid}`;

export function ChatPanel({ onMutate, collapsed, onToggle }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "intro",
      role: "system",
      content:
        "FinAlly online. I can analyze your portfolio, suggest trades, manage your watchlist, and execute orders for you. Try a starter below or just ask.",
      at: Date.now(),
    },
  ]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, busy]);

  async function submit(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    setBusy(true);
    setMessages((m) => [...m, { id: uid(), role: "user", content, at: Date.now() }]);
    setDraft("");
    try {
      const res = await sendChat({ message: content });
      setMessages((m) => [
        ...m,
        {
          id: uid(),
          role: "assistant",
          content: res.message || "(no response)",
          at: Date.now(),
          actions: res,
        },
      ]);
      // If the LLM did anything stateful, refetch the portfolio + watchlist.
      if (
        (res.trades && res.trades.length > 0) ||
        (res.watchlist_changes && res.watchlist_changes.length > 0)
      ) {
        onMutate();
      }
    } catch (e) {
      setMessages((m) => [
        ...m,
        {
          id: uid(),
          role: "system",
          content: `Error: ${(e as Error).message}`,
          at: Date.now(),
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(draft);
  }

  if (collapsed) {
    return (
      <button
        onClick={onToggle}
        className="panel flex h-full w-10 flex-col items-center justify-start gap-3 py-4"
        aria-label="Open AI chat"
      >
        <span className="block h-2 w-2 rounded-full bg-brand-purple animate-pulse-dot" />
        <span
          className="label-eyebrow whitespace-nowrap !text-brand-purple"
          style={{ writingMode: "vertical-rl" }}
        >
          AI · FinAlly
        </span>
      </button>
    );
  }

  return (
    <aside
      className="panel scanline relative flex h-full w-full flex-col overflow-hidden"
      aria-label="AI assistant"
    >
      <header className="flex items-center justify-between border-b border-chrome-border bg-bg-sunken/40 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="block h-2 w-2 rounded-full bg-brand-purple animate-pulse-dot" />
          <span className="label-eyebrow !text-brand-purple">AI · Copilot</span>
          <span className="font-mono text-2xs text-chrome-muted">Cerebras · gpt-oss-120b</span>
        </div>
        <button
          onClick={onToggle}
          aria-label="Collapse chat"
          className="text-chrome-muted hover:text-chrome-bright"
        >
          ›
        </button>
      </header>

      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto px-3 py-3"
        data-testid="chat-messages"
      >
        {messages.map((m) => (
          <ChatBubble key={m.id} message={m} />
        ))}
        {busy && (
          <div className="flex items-center gap-2 px-1">
            <span className="block h-2 w-2 rounded-full bg-brand-blue animate-pulse-dot" />
            <div
              className="chat-loading h-3 w-32"
              data-testid="chat-loading"
              aria-label="Assistant is thinking"
            />
          </div>
        )}
      </div>

      <div className="border-t border-chrome-border px-3 py-2">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {STARTERS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => void submit(s)}
              disabled={busy}
              className="rounded-none border border-chrome-border bg-bg-sunken px-2 py-0.5 font-mono text-2xs text-chrome-text hover:border-brand-purple hover:text-brand-purple disabled:opacity-40"
            >
              {s}
            </button>
          ))}
        </div>
        <form onSubmit={handleSubmit} className="flex items-stretch gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submit(draft);
              }
            }}
            rows={1}
            placeholder="Ask anything · Enter to send"
            className="input-cell flex-1 resize-none py-2"
            data-testid="chat-input"
            disabled={busy}
          />
          <button
            type="submit"
            className="btn-action btn-submit"
            disabled={busy || !draft.trim()}
            data-testid="chat-send"
          >
            Send
          </button>
        </form>
      </div>
    </aside>
  );
}

function ChatBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";
  const isSys = message.role === "system";

  if (isSys) {
    return (
      <div
        className="border-l-2 border-brand-yellow/50 bg-brand-yellow/[0.04] px-3 py-2 font-mono text-2xs text-chrome-text"
        data-testid="chat-message"
        data-role="system"
      >
        {message.content}
      </div>
    );
  }

  return (
    <div
      className={`flex ${isUser ? "justify-end" : "justify-start"}`}
      data-testid="chat-message"
      data-role={message.role}
    >
      <div
        className={`max-w-[88%] border px-3 py-2 ${
          isUser
            ? "border-brand-blue/40 bg-brand-blue/[0.08] text-chrome-bright"
            : "border-brand-purple/40 bg-bg-raised text-chrome-bright"
        }`}
      >
        <div className="mb-1 flex items-center justify-between gap-3">
          <span className="label-eyebrow">
            {isUser ? "You" : "FinAlly"}
          </span>
          <span className="font-mono text-2xs text-chrome-muted">
            {fmtTime(message.at)}
          </span>
        </div>
        <div className="whitespace-pre-wrap font-sans text-sm leading-snug text-chrome-bright">
          {message.content}
        </div>
        {message.actions && <ChatActions actions={message.actions} />}
      </div>
    </div>
  );
}

function ChatActions({ actions }: { actions: ChatResponse }) {
  const hasAny =
    (actions.trades?.length ?? 0) > 0 ||
    (actions.watchlist_changes?.length ?? 0) > 0 ||
    (actions.errors?.length ?? 0) > 0;
  if (!hasAny) return null;
  return (
    <div className="mt-2 space-y-1 border-t border-chrome-divider pt-2">
      {actions.trades.map((t) => (
        <div
          key={t.trade_id}
          className="flex items-center justify-between font-mono text-2xs"
          data-testid={`chat-action-trade-${t.ticker}`}
        >
          <span
            className={`px-1 ${t.side === "buy" ? "bg-up/20 text-up" : "bg-down/20 text-down"}`}
          >
            {t.side.toUpperCase()}
          </span>
          <span className="text-chrome-text">
            {t.quantity} {t.ticker} @ {fmtUSD(t.price, 2)}
          </span>
        </div>
      ))}
      {actions.watchlist_changes.map((w) => (
        <div
          key={`${w.action}-${w.ticker}`}
          className="flex items-center justify-between font-mono text-2xs text-brand-blue"
        >
          <span className="px-1">{w.action === "add" ? "+ WATCH" : "− WATCH"}</span>
          <span>{w.ticker}</span>
        </div>
      ))}
      {actions.errors.map((err, i) => (
        <div key={i} className="font-mono text-2xs text-down">
          ⚠ {err}
        </div>
      ))}
    </div>
  );
}
