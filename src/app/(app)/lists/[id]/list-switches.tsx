"use client";

import { setGroupBySection, useGroupBySection } from "@/client/sections";
import { copy } from "@/copy";
import { KeepScreenOnSwitch } from "../../_components/keep-screen-on";

/**
 * The switches below the list name: "Keep screen on" (#82; Settings has it
 * too) and "Group by section", for this list on this device. The
 * notifications of a list are only in Settings. On a narrow screen the
 * switches wrap.
 *
 * "Group by section" is there only if the items of the list (also the
 * checked ones) make 2 groups or more (groupCount): else the groups change
 * nothing. It is disabled until the setting is known, and while the
 * unchecked items make fewer than 2 groups (for example, all are checked).
 */
export function ListSwitches({
  listId,
  showGroup,
  canGroup,
}: {
  listId: string;
  /** False if all the items make fewer than 2 groups. */
  showGroup: boolean;
  /** False if the unchecked items make fewer than 2 groups. */
  canGroup: boolean;
}) {
  const grouped = useGroupBySection(listId);
  return (
    <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
      <KeepScreenOnSwitch />
      {showGroup && (
        <wa-switch
          suppressHydrationWarning
          disabled={grouped === undefined || !canGroup}
          checked={grouped === true}
          onChange={(event) =>
            setGroupBySection(
              listId,
              (event.currentTarget as unknown as HTMLInputElement).checked,
            )
          }
        >
          {copy.sections.group}
        </wa-switch>
      )}
    </div>
  );
}
