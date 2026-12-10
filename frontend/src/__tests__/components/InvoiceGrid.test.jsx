/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: InvoiceGrid
  File: components/InvoiceGrid.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  InvoiceGrid is the main dashboard view. Loading state, empty state, card
  rendering, selection highlighting, and delete wiring must all work correctly.
  A broken delete callback or missing selected class is invisible until a user
  reports it.

  WHAT WE VERIFY:
  ───────────────
  1.  Shows "Loading..." when loading=true
  2.  Shows "Nothing here yet" when filtered=[]
  3.  Renders correct number of invoice cards
  4.  Displays invoice number and customer name on each card
  5.  Selected card has "selected" class
  6.  Non-selected cards do not have "selected" class
  7.  Delete button click calls handleDelete with correct id
  8.  Card click calls selectFull with correct id
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect } from "vitest";
import InvoiceGrid from "../../features/invoices/InvoiceGrid";

describe("Dashboard", () => {

const MOCK_INVOICES = [
  { id: "1", receipt_number: "INV-000001", customer_name: "Alice", vendor_name: "My Biz", status: "draft", total: 100, date: "2026-04-14" },
  { id: "2", receipt_number: "INV-000002", customer_name: "Bob",   vendor_name: "My Biz", status: "sent",  total: 200, date: "2026-04-18" },
];

function renderGrid(overrides = {}) {
  const props = {
    loading: false,
    filtered: MOCK_INVOICES,
    selectedReceipt: null,
    swipedId: null,
    setSwipedId: vi.fn(),
    handleDelete: vi.fn(),
    selectFull: vi.fn(),
    ...overrides,
  };
  render(<InvoiceGrid {...props} />);
  return props;
}

describe("InvoiceGrid: states", () => {
  it("shows Loading... when loading=true", () => {
    renderGrid({ loading: true });
    expect(screen.getByText("Loading...")).toBeInTheDocument();
  });

  it("shows Nothing here yet when filtered is empty", () => {
    renderGrid({ filtered: [] });
    expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
  });

  it("adds the next step under Nothing here yet when one is given", () => {
    renderGrid({ filtered: [], emptyHint: "Use New invoice to make your first one." });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Nothing here yet");
    expect(screen.getByText("Use New invoice to make your first one.")).toBeInTheDocument();
  });

  it("renders the correct number of cards", () => {
    renderGrid();
    expect(screen.getByText("INV-000001")).toBeInTheDocument();
    expect(screen.getByText("INV-000002")).toBeInTheDocument();
  });

  it("displays customer name on each card", () => {
    renderGrid();
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
  });

  it("renders a .card-date element for every invoice, with the correct formatted date", () => {
    renderGrid();
    const dates = document.querySelectorAll(".card-date");
    expect(dates).toHaveLength(2);
    expect(dates[0].textContent).toBe("Apr 14");
    expect(dates[1].textContent).toBe("Apr 18");
  });

  it("renders an empty .card-date element when an invoice has no date (no 'Invalid Date' leak)", () => {
    renderGrid({ filtered: [{ ...MOCK_INVOICES[0], date: null }] });
    const date = document.querySelector(".card-date");
    expect(date).not.toBeNull();
    expect(date.textContent).toBe("");
  });

  it("applies the view-row modifier class when viewMode='row'", () => {
    renderGrid({ viewMode: "row" });
    const container = document.querySelector(".receipt-grid");
    expect(container.classList.contains("view-row")).toBe(true);
  });

  it("does NOT apply the view-row modifier class when viewMode='grid'", () => {
    renderGrid({ viewMode: "grid" });
    const container = document.querySelector(".receipt-grid");
    expect(container.classList.contains("view-row")).toBe(false);
  });
});

describe("InvoiceGrid: selection", () => {
  it("selected card has 'selected' class", () => {
    renderGrid({ selectedReceipt: MOCK_INVOICES[0] });
    const cards = document.querySelectorAll(".receipt-card");
    expect(cards[0].classList.contains("selected")).toBe(true);
  });

  it("non-selected cards do not have 'selected' class", () => {
    renderGrid({ selectedReceipt: MOCK_INVOICES[0] });
    const cards = document.querySelectorAll(".receipt-card");
    expect(cards[1].classList.contains("selected")).toBe(false);
  });
});

describe("InvoiceGrid: interactions", () => {
  it("card click calls selectFull with correct id", () => {
    const { selectFull } = renderGrid();
    const cards = document.querySelectorAll(".receipt-card");
    fireEvent.click(cards[0]);
    expect(selectFull).toHaveBeenCalledWith("1");
  });

  it("delete button calls handleDelete with correct id", () => {
    const { handleDelete } = renderGrid();
    const deleteButtons = document.querySelectorAll(".card-delete");
    fireEvent.click(deleteButtons[0]);
    expect(handleDelete).toHaveBeenCalledWith("1");
  });
});


// On a phone, scrolling the list used to open invoices: a finger that
// scrolled, or a tap that only stopped a moving list, counted as a tap.
describe("InvoiceGrid: scrolling on a phone does not open invoices", () => {
  const touch = (x, y) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] });

  it("a finger that moved up the list does not open the card it started on", () => {
    const { selectFull } = renderGrid();
    const card = document.querySelectorAll(".receipt-card")[0];
    fireEvent.touchStart(card, touch(100, 300));
    fireEvent.touchMove(card, touch(102, 240));
    fireEvent.touchEnd(card, touch(102, 240));
    fireEvent.click(card);
    expect(selectFull).not.toHaveBeenCalled();
  });

  it("a tap that stops a moving list does not open a card", () => {
    const { selectFull } = renderGrid();
    const card = document.querySelectorAll(".receipt-card")[0];
    fireEvent.scroll(document);
    fireEvent.touchStart(card, touch(100, 300));
    fireEvent.touchEnd(card, touch(100, 300));
    fireEvent.click(card);
    expect(selectFull).not.toHaveBeenCalled();
  });

  it("a plain tap still opens the card, even right after a scroll was ignored", () => {
    const { selectFull } = renderGrid();
    const card = document.querySelectorAll(".receipt-card")[0];
    fireEvent.touchStart(card, touch(100, 300));
    fireEvent.touchMove(card, touch(100, 220));
    fireEvent.click(card);
    expect(selectFull).not.toHaveBeenCalled();
    fireEvent.touchStart(card, touch(100, 300));
    fireEvent.touchEnd(card, touch(101, 301));
    fireEvent.click(card);
    expect(selectFull).toHaveBeenCalledWith("1");
  });
});

}); // Dashboard