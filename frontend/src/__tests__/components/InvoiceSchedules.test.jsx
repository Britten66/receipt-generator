/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: Remind me to invoice (Profile window)
  File: components/InvoiceSchedules.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHAT WE VERIFY:
  ───────────────
  1. Saved reminders show in plain words ("The 17th of every month, ...")
  2. Adding one sends numbers, not text, and shows it straight away
  3. An empty client name is caught before anything is sent
  4. Pause and Remove work, and a failed save says so
  5. Notifications: the right message and button for each device state,
     including iPhone in Safari (add to Home Screen first)
  6. No accessibility violations
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, describe, it, expect, beforeEach } from "vitest";
import axe from "axe-core";

vi.mock("../../api/invoiceSchedules", () => ({
  listSchedules: vi.fn(),
  createSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
}));
vi.mock("../../api/push", () => ({
  getPushConfig: vi.fn(),
  pushState: vi.fn(),
  turnPushOn: vi.fn(),
  turnPushOff: vi.fn(),
  sendTestPush: vi.fn(),
}));

import { createSchedule, deleteSchedule, listSchedules, updateSchedule } from "../../api/invoiceSchedules";
import { getPushConfig, pushState, sendTestPush, turnPushOn } from "../../api/push";
import InvoiceSchedules from "../../features/reminders/InvoiceSchedules";
import { describeSchedule } from "../../features/reminders/scheduleText";
import { SHOW_TIP_EVENT } from "../../features/install/homeScreen";

const hartley = { id: "s1", client_name: "Hartley Plumbing", day_of_month: 17, lead_days: 5, timezone: "America/Halifax", active: true };

beforeEach(() => {
  vi.clearAllMocks();
  listSchedules.mockResolvedValue([hartley]);
  getPushConfig.mockResolvedValue({ configured: true, publicKey: "key" });
  pushState.mockResolvedValue("off");
});

describe("Dashboard", () => {
  describe("Remind me to invoice", () => {
    it("shows saved reminders in plain words", async () => {
      render(<InvoiceSchedules />);
      expect(await screen.findByText("Hartley Plumbing")).toBeInTheDocument();
      expect(screen.getByText("The 17th of every month, 5 days ahead and on the day")).toBeInTheDocument();
      expect(describeSchedule({ day_of_month: 31, lead_days: 0 })).toBe("The 31st (or the month's last day) of every month, on the day");
      expect(describeSchedule({ day_of_month: 1, lead_days: 1 })).toBe("The 1st of every month, 1 day ahead and on the day");
    });

    it("adds a reminder with numbers and shows it straight away", async () => {
      const user = userEvent.setup();
      createSchedule.mockResolvedValue({ id: "s2", client_name: "Maple Street Cafe", day_of_month: 1, lead_days: 3, active: true });
      render(<InvoiceSchedules clientNames={["Maple Street Cafe", "Maple Street Cafe", null]} />);
      await screen.findByText("Hartley Plumbing");

      await user.type(screen.getByLabelText("Client"), "Maple Street Cafe");
      await user.selectOptions(screen.getByLabelText("Day of the month"), "1");
      await user.selectOptions(screen.getByLabelText("Remind me"), "3");
      await user.click(screen.getByRole("button", { name: "Add reminder" }));

      expect(createSchedule).toHaveBeenCalledWith({ client_name: "Maple Street Cafe", day_of_month: 1, lead_days: 3 });
      expect(await screen.findByText("Maple Street Cafe", { selector: ".sched-client" })).toBeInTheDocument();
      expect(screen.getByLabelText("Client")).toHaveValue("");
    });

    it("asks for the client's name before sending anything", async () => {
      const user = userEvent.setup();
      render(<InvoiceSchedules />);
      await screen.findByText("Hartley Plumbing");
      await user.click(screen.getByRole("button", { name: "Add reminder" }));
      expect(screen.getByRole("alert")).toHaveTextContent("Add the client's name.");
      expect(createSchedule).not.toHaveBeenCalled();
    });

    it("pauses and removes a reminder", async () => {
      const user = userEvent.setup();
      updateSchedule.mockResolvedValue({ ...hartley, active: false });
      deleteSchedule.mockResolvedValue({ deleted: true });
      render(<InvoiceSchedules />);
      await screen.findByText("Hartley Plumbing");

      await user.click(screen.getByRole("button", { name: "Pause" }));
      expect(updateSchedule).toHaveBeenCalledWith("s1", { active: false });
      expect(await screen.findByText("Paused")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Remove the reminder for Hartley Plumbing" }));
      expect(deleteSchedule).toHaveBeenCalledWith("s1");
      await waitFor(() => expect(screen.queryByText("Hartley Plumbing")).not.toBeInTheDocument());
    });

    it("shows a failed load quietly, without an alert", async () => {
      listSchedules.mockRejectedValue(new Error("offline"));
      render(<InvoiceSchedules />);
      expect(await screen.findByText(/Couldn't load your reminders/)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("says so when a save fails", async () => {
      const user = userEvent.setup();
      updateSchedule.mockRejectedValue(new Error("Could not save the reminder. Please try again."));
      render(<InvoiceSchedules />);
      await screen.findByText("Hartley Plumbing");
      await user.click(screen.getByRole("button", { name: "Pause" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the reminder.");
    });
  });

  describe("Remind me to invoice: notifications", () => {
    it("turns notifications on from a tap and offers a test", async () => {
      const user = userEvent.setup();
      turnPushOn.mockResolvedValue("on");
      sendTestPush.mockResolvedValue({ sent: 1, phones: 1 });
      render(<InvoiceSchedules />);

      await user.click(await screen.findByRole("button", { name: "Turn on notifications" }));
      expect(turnPushOn).toHaveBeenCalledWith({ configured: true, publicKey: "key" });
      expect(await screen.findByText("Notifications are on for this device.")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Send a test" }));
      expect(await screen.findByText("Sent. It should arrive in a few seconds.")).toBeInTheDocument();
    });

    it("on iPhone in Safari, points to adding the app to the Home Screen", async () => {
      const user = userEvent.setup();
      pushState.mockResolvedValue("needs-install");
      const shown = vi.fn();
      window.addEventListener(SHOW_TIP_EVENT, shown);
      render(<InvoiceSchedules />);

      expect(await screen.findByText(/notifications work once InvoicePrepper is on your Home Screen/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Show me how" }));
      expect(shown).toHaveBeenCalledTimes(1);
      window.removeEventListener(SHOW_TIP_EVENT, shown);
    });

    it("explains blocked notifications and the email backup", async () => {
      pushState.mockResolvedValue("blocked");
      render(<InvoiceSchedules />);
      expect(await screen.findByText(/Notifications are blocked for InvoicePrepper/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Turn on notifications" })).not.toBeInTheDocument();
      expect(screen.getByText("Without notifications, we email you instead. Nothing is ever sent to your clients.")).toBeInTheDocument();
    });

    it("has no accessibility violations", async () => {
      const { container } = render(<InvoiceSchedules />);
      await screen.findByText("Hartley Plumbing");
      const results = await axe.run(container);
      expect(results.violations).toEqual([]);
    });
  });
});
