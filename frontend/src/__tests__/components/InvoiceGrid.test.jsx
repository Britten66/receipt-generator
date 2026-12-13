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
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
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


// On a phone, scrolling the list used to slide cards open and show the red
// Delete: a thumb that drifted left at the start of a scroll locked the card
// into a sideways drag for the rest of the gesture.
describe("InvoiceGrid: scrolling on a phone never opens Delete", () => {
  const touch = (x, y) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] });
  const firstCard = () => document.querySelectorAll(".receipt-card")[0];

  it("a scroll that starts with a small leftward drift does not open Delete", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(200, 500));
    fireEvent.touchMove(card, touch(192, 494)); // slightly more left than up
    fireEvent.touchMove(card, touch(150, 300)); // then a long scroll up the list
    fireEvent.touchEnd(card, touch(150, 300));
    expect(setSwipedId).not.toHaveBeenCalled();
    expect(card.style.transform).toBe("");
  });

  it("a thumb scroll that arcs to the left does not open Delete", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(260, 600));
    fireEvent.touchMove(card, touch(254, 585));
    fireEvent.touchMove(card, touch(200, 400));
    fireEvent.touchEnd(card, touch(200, 400));
    expect(setSwipedId).not.toHaveBeenCalled();
  });

  it("a finger that lands while the list is still moving does not start a swipe", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.scroll(document);
    fireEvent.touchStart(card, touch(200, 300));
    fireEvent.touchMove(card, touch(100, 302));
    fireEvent.touchEnd(card, touch(100, 302));
    expect(setSwipedId).not.toHaveBeenCalled();
  });

  it("a sideways swipe that turns into a scroll puts the card back", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(200, 300));
    fireEvent.touchMove(card, touch(170, 302)); // clearly sideways
    expect(card.parentElement.dataset.dragging).toBe("true");
    fireEvent.touchMove(card, touch(150, 200)); // then mostly up
    fireEvent.touchEnd(card, touch(150, 200));
    expect(setSwipedId).not.toHaveBeenCalled();
    expect(card.style.transform).toBe("translate3d(0px, 0, 0)");
  });

  it("a cancelled touch (iOS took over the scroll) puts the card back", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(200, 300));
    fireEvent.touchMove(card, touch(150, 302));
    fireEvent.touchCancel(card, touch(150, 302));
    expect(setSwipedId).not.toHaveBeenCalled();
    expect(card.style.transform).toBe("translate3d(0px, 0, 0)");
    // Once the slide back finishes, the card hands back to CSS and the red
    // button behind it is hidden again.
    fireEvent.transitionEnd(card, { propertyName: "transform" });
    expect(card.style.transform).toBe("");
    expect(card.parentElement.dataset.dragging).toBeUndefined();
  });

  it("a clear swipe to the left still opens Delete", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(250, 300));
    fireEvent.touchMove(card, touch(235, 302));
    fireEvent.touchMove(card, touch(160, 306));
    fireEvent.touchEnd(card, touch(160, 306));
    expect(setSwipedId).toHaveBeenCalledWith("1");
  });

  it("a swipe to the right still closes an open card", () => {
    const { setSwipedId } = renderGrid({ swipedId: "1" });
    const card = firstCard();
    fireEvent.touchStart(card, touch(150, 300));
    fireEvent.touchMove(card, touch(165, 301));
    fireEvent.touchMove(card, touch(220, 303));
    fireEvent.touchEnd(card, touch(220, 303));
    expect(setSwipedId).toHaveBeenCalledWith(null);
  });

  it("scrolling the list closes a card left open", () => {
    const { setSwipedId } = renderGrid({ swipedId: "1" });
    fireEvent.scroll(document);
    expect(setSwipedId).toHaveBeenCalledWith(null);
  });

  it("only the open card's wrapper is marked open, so only its Delete can show", () => {
    renderGrid({ swipedId: "2" });
    const wrappers = document.querySelectorAll(".swipe-wrapper");
    expect(wrappers[0].classList.contains("open")).toBe(false);
    expect(wrappers[1].classList.contains("open")).toBe(true);
  });
});


// The swipe used to feel rough: the card sat still for 10px then jumped, a
// quick short flick snapped back shut, and the card stopped dead at the end.
describe("InvoiceGrid: the swipe feels smooth", () => {
  const touch = (x, y) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] });
  const firstCard = () => document.querySelectorAll(".receipt-card")[0];
  const drawn = (card) => parseFloat(card.style.transform.match(/translate3d\((-?[\d.]+)px/)[1]);
  let clock;
  beforeEach(() => { clock = 1000; vi.spyOn(performance, "now").mockImplementation(() => clock); });
  afterEach(() => vi.restoreAllMocks());

  it("starts moving from where it is, with no jump once the swipe is recognised", () => {
    renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(250, 300));
    clock += 16; fireEvent.touchMove(card, touch(238, 301)); // 12px: just past the 10px it takes to decide
    expect(drawn(card)).toBe(-2);
    clock += 16; fireEvent.touchMove(card, touch(230, 301));
    expect(drawn(card)).toBe(-10);
  });

  it("a short quick flick to the left opens Delete", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(250, 300));
    clock += 16; fireEvent.touchMove(card, touch(236, 301));
    clock += 16; fireEvent.touchMove(card, touch(222, 301));
    clock += 8;  fireEvent.touchEnd(card, touch(220, 301)); // 30px in 40ms
    expect(setSwipedId).toHaveBeenCalledWith("1");
    expect(card.style.transform).toBe("translate3d(-76px, 0, 0)");
  });

  it("the same short distance done slowly stays shut", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(250, 300));
    clock += 200; fireEvent.touchMove(card, touch(236, 301));
    clock += 200; fireEvent.touchMove(card, touch(222, 301));
    clock += 200; fireEvent.touchEnd(card, touch(222, 301)); // finger had stopped before lifting
    expect(setSwipedId).not.toHaveBeenCalled();
    expect(card.style.transform).toBe("translate3d(0px, 0, 0)");
  });

  it("a slow swipe past halfway opens, even with no flick", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(250, 300));
    for (let x = 244; x >= 190; x -= 6) { clock += 40; fireEvent.touchMove(card, touch(x, 301)); }
    clock += 300; fireEvent.touchEnd(card, touch(190, 301));
    expect(setSwipedId).toHaveBeenCalledWith("1");
  });

  it("dragged past the open point, the card gives a little instead of stopping dead", () => {
    renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(300, 300));
    clock += 16; fireEvent.touchMove(card, touch(280, 301));
    clock += 16; fireEvent.touchMove(card, touch(160, 301)); // 130px past the 10px start
    const x = drawn(card);
    expect(x).toBeLessThan(-76);
    expect(x).toBeGreaterThan(-76 - 48);
    clock += 16; fireEvent.touchMove(card, touch(60, 301)); // much further: barely more
    expect(drawn(card)).toBeLessThan(x);
    expect(drawn(card)).toBeGreaterThan(-76 - 48);
  });

  it("dragging a shut card to the right gives a little, then it slides back shut", () => {
    const { setSwipedId } = renderGrid();
    const card = firstCard();
    fireEvent.touchStart(card, touch(100, 300));
    clock += 16; fireEvent.touchMove(card, touch(115, 301));
    clock += 16; fireEvent.touchMove(card, touch(200, 301));
    expect(drawn(card)).toBeGreaterThan(0);
    expect(drawn(card)).toBeLessThan(20);
    clock += 16; fireEvent.touchEnd(card, touch(200, 301));
    expect(setSwipedId).not.toHaveBeenCalled();
    expect(card.style.transform).toBe("translate3d(0px, 0, 0)");
  });

  it("a card caught halfway through its slide follows the finger from there", () => {
    renderGrid();
    const card = firstCard();
    card.style.transform = "translate3d(-40px, 0, 0)"; // mid-snap
    fireEvent.touchStart(card, touch(250, 300));
    clock += 16; fireEvent.touchMove(card, touch(238, 301));
    expect(drawn(card)).toBe(-42);
  });
});

}); // Dashboard