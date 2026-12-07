import { useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { DayPicker } from "react-day-picker";
import { Calendar as CalendarIcon, X as XIcon } from "lucide-react";
import { format, parseISO, isValid } from "date-fns";
import "react-day-picker/style.css";
import "./DatePicker.css";

// A Radix Popover + react-day-picker wrapper. Drop-in for native <input type="date">.
// Props:
//   value:       "YYYY-MM-DD" string or empty
//   onChange:    receives "YYYY-MM-DD" or "" when cleared
//   placeholder: text shown when empty
//   className:   applied to the trigger button (so you can keep the .field look)
//   clearable:   show an X to clear the value
//   disabled
//   labelledBy:  optional id of the visible label. The trigger is then announced
//                as "<label> <chosen date>" instead of just the date.
//   id:          optional id for the trigger button
export default function DatePicker({
  value,
  onChange,
  placeholder = "Pick a date",
  className = "",
  clearable = true,
  disabled = false,
  labelledBy,
  id,
}) {
  const [open, setOpen] = useState(false);
  const valueId = useId();
  const date = value && isValid(parseISO(value)) ? parseISO(value) : undefined;
  const shown = date ? format(date, "MMM d, yyyy") : placeholder;

  /*
    The old trigger used aria-label={placeholder}, which overrode the visible
    text, so a screen reader heard "Pick a date" even after a date was chosen.
    Now the name comes from the label (when given) plus the visible value.
  */
  const nameProps = labelledBy
    ? { "aria-labelledby": `${labelledBy} ${valueId}` }
    : {};

  return (
    <div className="datepicker-wrap">
      <Popover.Root open={open} onOpenChange={disabled ? undefined : setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            className={`datepicker-trigger ${className}`}
            {...nameProps}
          >
            <CalendarIcon size={14} strokeWidth={1.75} className="datepicker-icon" aria-hidden="true" />
            <span id={valueId} className={`datepicker-value${date ? "" : " datepicker-placeholder"}`}>
              {shown}
            </span>
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="datepicker-popover"
            sideOffset={6}
            align="start"
            collisionPadding={12}
          >
            <DayPicker
              mode="single"
              selected={date}
              onSelect={(d) => {
                if (d) onChange(format(d, "yyyy-MM-dd"));
                else onChange("");
                setOpen(false);
              }}
              weekStartsOn={1}
              showOutsideDays
            />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {/*
        The clear control used to be a role="button" span inside the trigger
        button, which is a button nested in a button: screen readers either
        skip it or merge the two. It is now a real sibling button laid over
        the right edge of the trigger.
      */}
      {clearable && date && !disabled && (
        <button
          type="button"
          aria-label="Clear date"
          className="datepicker-clear"
          onClick={() => onChange("")}
        >
          <XIcon size={12} strokeWidth={2} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
