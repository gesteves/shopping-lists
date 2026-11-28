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
 * "Group by section" is disabled until the setting is known, and while
 * no item is unchecked: the checked items are not in groups. It is not
 * there if no item has a section: the groups would be only "Other".
 */
export function ListSwitches({
  listId,
  showGroup,
  canGroup,
}: {
  listId: string;
  /** False if no item of the list has a section (hasSections). */
  showGroup: boolean;
  /** False if no item is unchecked: then there is nothing to group. */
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
