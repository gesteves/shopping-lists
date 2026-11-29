"use client";

import { setGroupBySection, useGroupBySection } from "@/client/sections";
import { copy } from "@/copy";
import { KeepScreenOnSwitch } from "../../_components/keep-screen-on";
import { Switch } from "../../_components/wa";

/**
 * The switches below the list name: "Keep screen on" (#82; Settings has it
 * too) and "Group by section", for this list on this device. The
 * notifications of a list are only in Settings. On a narrow screen the
 * switches wrap.
 *
 * "Group by section" is there only if the unchecked items make 2 groups or
 * more (groupCount): else the groups change nothing. It is disabled only
 * until the setting is known.
 */
export function ListSwitches({
  listId,
  showGroup,
}: {
  listId: string;
  /** False if the unchecked items make fewer than 2 groups. */
  showGroup: boolean;
}) {
  const grouped = useGroupBySection(listId);
  return (
    <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
      <KeepScreenOnSwitch />
      {showGroup && (
        <Switch
          disabled={grouped === undefined}
          checked={grouped === true}
          onToggle={(checked) => setGroupBySection(listId, checked)}
        >
          {copy.sections.group}
        </Switch>
      )}
    </div>
  );
}
