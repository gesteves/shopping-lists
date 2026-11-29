"use client";

import { useState, type ReactNode } from "react";
import { useMedia } from "@/client/use-media";
import { useWaEvents } from "./wa";

/**
 * The value of a sheet: the last value that is not null, thus the content
 * stays while the sheet closes. `opens` changes at each open: a form with
 * it in its key is new at each open, with the values of that time (#140).
 */
export function useLatched<T>(value: T | null): {
  shown: T | null;
  opens: number;
} {
  const [shown, setShown] = useState(value);
  if (value && value !== shown) setShown(value);
  const [opens, setOpens] = useState(value ? 1 : 0);
  const [open, setOpen] = useState(value !== null);
  if ((value !== null) !== open) {
    setOpen(value !== null);
    if (value) setOpens(opens + 1);
  }
  return { shown, opens };
}

/**
 * A bottom drawer on a phone, a dialog on a large screen. `onClose` runs
 * after it hides.
 */
export function ResponsiveSheet({
  open,
  label,
  onClose,
  children,
}: {
  open: boolean;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const large = useMedia("(min-width: 64rem)");
  const ref = useWaEvents<HTMLElement>({
    "wa-after-hide": (event) => {
      // Only the sheet: the fields in it fire their own hide events.
      if (event.target === event.currentTarget) onClose();
    },
  });
  return large ? (
    <wa-dialog
      suppressHydrationWarning
      ref={ref}
      open={open}
      label={label}
      light-dismiss
    >
      {children}
    </wa-dialog>
  ) : (
    <wa-drawer
      suppressHydrationWarning
      ref={ref}
      open={open}
      label={label}
      placement="bottom"
      light-dismiss
      style={{ "--size": "auto" }}
    >
      {children}
    </wa-drawer>
  );
}
