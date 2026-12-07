"use client";

import { savePreferences, usePreferences } from "@/client/preferences";
import { showToast } from "@/client/toasts";
import { useMedia } from "@/client/use-media";
import { copy } from "@/copy";
import { Switch } from "../_components/wa";

/**
 * "Emoji shower" (#241) in Settings → General: on or off for all the
 * devices of the user. The server keeps it, thus a change needs the
 * network. The switch is disabled until the setting is known.
 */
export function EmojiShowerSetting() {
  const preferences = usePreferences();
  const reducedMotion = useMedia("(prefers-reduced-motion: reduce)");

  async function toggle(on: boolean, control: HTMLInputElement) {
    try {
      await savePreferences({ emojiShower: on });
    } catch {
      // The switch shows the saved value again.
      control.checked = !on;
      showToast({ message: copy.settings.emojiShowerFailed(on) });
    }
  }

  return (
    <section aria-labelledby="animations" className="flex flex-col gap-3">
      <h2 id="animations" className="text-xl font-semibold">
        {copy.settings.animations}
      </h2>
      <Switch
        disabled={preferences === undefined}
        checked={preferences?.emojiShower === true}
        onToggle={toggle}
        hint={
          reducedMotion
            ? copy.settings.emojiShowerReducedMotion
            : copy.settings.emojiShowerHint
        }
      >
        {copy.settings.emojiShower}
      </Switch>
    </section>
  );
}
