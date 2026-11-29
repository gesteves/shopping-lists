"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { copy } from "@/copy";
import { showToast } from "@/client/toasts";
import {
  cleanDisplayName,
  DISPLAY_NAME_MAX,
  type DisplayNameResponse,
} from "@/shared/profile";

/**
 * The display name (#212). It starts as the Google name. An empty name goes
 * back to the Google name. The server saves it, thus it needs the network.
 */
export function DisplayNameSetting({
  name,
  googleName,
}: {
  /** The name that the app shows now. */
  name: string;
  /** The Google given name: the name when the field is empty. */
  googleName: string;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(name);
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  const next = cleanDisplayName(value) || googleName;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || next === saved) return;
    setSaving(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: cleanDisplayName(value) }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as DisplayNameResponse;
      setSaved(body.name);
      setValue(body.name);
      showToast({ message: copy.settings.displayNameSaved });
      // The header shows the name from the server.
      router.refresh();
    } catch {
      // The field keeps the value: the user can try again (#104).
      showToast({ message: copy.settings.displayNameFailed });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="profile" className="flex flex-col gap-3">
      <h2 id="profile" className="text-xl font-semibold">
        {copy.settings.profile}
      </h2>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <wa-input
          suppressHydrationWarning
          label={copy.settings.displayName}
          hint={copy.settings.displayNameHint(googleName)}
          value={value}
          onInput={(e) => setValue((e.target as HTMLInputElement).value)}
          maxlength={DISPLAY_NAME_MAX}
          autocomplete="nickname"
          enterkeyhint="done"
        ></wa-input>
        <div className="flex justify-end">
          <wa-button
            suppressHydrationWarning
            type="submit"
            variant="brand"
            disabled={next === saved}
            loading={saving}
          >
            {copy.common.save}
          </wa-button>
        </div>
      </form>
    </section>
  );
}
