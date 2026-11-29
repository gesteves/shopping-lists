"use client";

import { useState } from "react";
import { clampQuantity, stepperMax } from "@/shared/quantity";

/**
 * A quantity from 1 to INPUT_QUANTITY_MAX (99), or to the first value if it
 * is larger (#184: an item from MCP can have 120). The − and + buttons are
 * "Fewer" and "More" (web-awesome-setup.ts). When the user ends an edit
 * (`change`), the field shows the saved value: 0, an empty field, or more
 * than the maximum give the clamped value (#104).
 *
 * At the maximum, wa-number-input disables "+". A tap of a stepper button
 * still sends `input` and `change`, also when the value does not change.
 */
export function Stepper({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
}) {
  // The value at mount sets the maximum. The item sheet mounts a new form
  // at each open.
  const [max] = useState(() => stepperMax(value));
  function onInput(event: Event) {
    const raw = (event.target as HTMLInputElement).value;
    // While the user types, keep a value that is not a number yet (an empty
    // field). The change event clamps it.
    const next = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(next)) {
      onChange(clampQuantity(raw, value, max));
    }
  }
  function onCommit(event: Event) {
    const field = event.target as HTMLInputElement;
    const next = clampQuantity(field.value, value, max);
    onChange(next);
    if (field.value !== String(next)) field.value = String(next);
  }
  return (
    <wa-number-input
      suppressHydrationWarning
      label={label}
      value={String(value)}
      min={1}
      max={max}
      onInput={onInput}
      onChange={onCommit}
      inputmode="numeric"
      // No shrink beside the section select (a flex row). The padding of the
      // number is in globals.css.
      className="w-40 shrink-0"
    ></wa-number-input>
  );
}
