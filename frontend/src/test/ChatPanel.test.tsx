import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { ChatPanel } from "@/components/ChatPanel";

vi.mock("@/lib/api", () => ({
  sendChat: vi.fn(),
}));

import { sendChat } from "@/lib/api";

describe("ChatPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the intro system message on first paint", () => {
    const { getByTestId } = render(
      <ChatPanel onMutate={() => {}} collapsed={false} onToggle={() => {}} />,
    );
    expect(getByTestId("chat-messages").textContent).toContain("FinAlly online");
  });

  it("disables send when input is empty", () => {
    const { getByTestId } = render(
      <ChatPanel onMutate={() => {}} collapsed={false} onToggle={() => {}} />,
    );
    expect((getByTestId("chat-send") as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends a chat message and renders the assistant reply", async () => {
    vi.mocked(sendChat).mockResolvedValue({
      message: "Looks healthy.",
      trades: [],
      errors: [],
      watchlist_changes: [],
    });
    const { getByTestId, queryByTestId } = render(
      <ChatPanel onMutate={() => {}} collapsed={false} onToggle={() => {}} />,
    );
    const input = getByTestId("chat-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "how am I doing" } });
    fireEvent.click(getByTestId("chat-send"));

    // Loading indicator while in-flight
    await waitFor(() => expect(queryByTestId("chat-loading")).toBeInTheDocument());

    await waitFor(() => {
      expect(getByTestId("chat-messages").textContent).toContain("Looks healthy.");
      expect(queryByTestId("chat-loading")).not.toBeInTheDocument();
    });
  });

  it("renders inline trade confirmations when the LLM auto-executes", async () => {
    vi.mocked(sendChat).mockResolvedValue({
      message: "Bought 5 NVDA.",
      trades: [
        {
          trade_id: "t1",
          ticker: "NVDA",
          side: "buy",
          quantity: 5,
          price: 900.12,
          executed_at: new Date().toISOString(),
        },
      ],
      errors: [],
      watchlist_changes: [],
    });
    const onMutate = vi.fn();
    const { getByTestId } = render(
      <ChatPanel onMutate={onMutate} collapsed={false} onToggle={() => {}} />,
    );
    fireEvent.change(getByTestId("chat-input"), { target: { value: "buy 5 NVDA" } });
    fireEvent.click(getByTestId("chat-send"));
    await waitFor(() => {
      expect(getByTestId("chat-action-trade-NVDA")).toBeInTheDocument();
      expect(onMutate).toHaveBeenCalled();
    });
  });

  it("submits on Enter without Shift", async () => {
    vi.mocked(sendChat).mockResolvedValue({
      message: "hi",
      trades: [],
      errors: [],
      watchlist_changes: [],
    });
    const { getByTestId } = render(
      <ChatPanel onMutate={() => {}} collapsed={false} onToggle={() => {}} />,
    );
    const input = getByTestId("chat-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "yo" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: false });
    await waitFor(() => expect(sendChat).toHaveBeenCalledWith({ message: "yo" }));
  });

  it("collapses into a vertical rail when collapsed=true", () => {
    const onToggle = vi.fn();
    const { getByLabelText } = render(
      <ChatPanel onMutate={() => {}} collapsed={true} onToggle={onToggle} />,
    );
    const btn = getByLabelText(/open ai chat/i);
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalled();
  });
});
