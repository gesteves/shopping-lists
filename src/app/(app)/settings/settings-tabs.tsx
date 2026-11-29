"use client";

import { useEffect, useState, type ReactNode } from "react";
import { copy } from "@/copy";
import { useWaEvents } from "../_components/wa";

/** The tabs of Settings (#210). The first tab opens when the hash has none. */
export const SETTINGS_TABS = [
  "general",
  "notifications",
  "apps",
  "admin",
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** The tab that the hash of the URL selects, if it is one of `tabs`. */
function tabFromHash(tabs: SettingsTab[]): SettingsTab | null {
  const name = window.location.hash.slice(1);
  return tabs.find((t) => t === name) ?? null;
}

/**
 * The tab group of Settings. `panels` has the content of each tab; a tab
 * with no content (Admin for a user who is not an admin) does not show.
 * The hash of the URL selects a tab (`/settings#notifications`), and a
 * change of the tab updates the hash.
 */
export function SettingsTabs({
  panels,
}: {
  panels: Partial<Record<SettingsTab, ReactNode>>;
}) {
  const tabs = SETTINGS_TABS.filter((t) => panels[t] !== undefined);
  const [active, setActive] = useState<SettingsTab>(tabs[0]);

  // The server does not get the hash: read it after hydration.
  const key = tabs.join();
  useEffect(() => {
    const list = key.split(",") as SettingsTab[];
    const sync = () => {
      const tab = tabFromHash(list);
      if (tab) setActive(tab);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [key]);

  const ref = useWaEvents<HTMLElement>({
    "wa-tab-show": (event) => {
      const name = (event as CustomEvent<{ name: SettingsTab }>).detail.name;
      setActive(name);
      const url = new URL(window.location.href);
      url.hash = name === tabs[0] ? "" : name;
      // Replace, so Back leaves Settings and does not go through each tab.
      window.history.replaceState(window.history.state, "", url);
    },
  });

  return (
    <wa-tab-group suppressHydrationWarning ref={ref} active={active}>
      {tabs.map((t) => (
        // The group sets `active` on its tabs: the tab type has no prop.
        <wa-tab suppressHydrationWarning key={t} panel={t}>
          {copy.settings.tabs[t]}
        </wa-tab>
      ))}
      {tabs.map((t) => (
        <wa-tab-panel
          suppressHydrationWarning
          key={t}
          name={t}
          active={t === active}
        >
          <div className="flex flex-col gap-10 pt-2">{panels[t]}</div>
        </wa-tab-panel>
      ))}
    </wa-tab-group>
  );
}
