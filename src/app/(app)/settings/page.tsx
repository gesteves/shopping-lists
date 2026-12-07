import type { Metadata } from "next";
import { Suspense } from "react";
import { copy } from "@/copy";
import { mcpResource } from "@/lib/oauth";
import { requireUser } from "@/lib/session";
import { getDb } from "@/db/client";
import { listConnectedApps } from "@/server/connected-apps";
import { KeepScreenOnSetting } from "../_components/keep-screen-on";
import { ConnectedApps } from "./connected-apps";
import { DisplayNameSetting } from "./display-name";
import { EmojiShowerSetting } from "./emoji-shower-setting";
import { NotificationSettings } from "./notification-settings";
import { SettingsTabs } from "./settings-tabs";
import { StoreSectionsSetting } from "./store-sections";

export const metadata: Metadata = {
  title: copy.app.pageTitle(copy.settings.title),
};

export default function SettingsPage() {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-8 py-6">
      <h1 className="text-3xl font-bold tracking-tight">
        {copy.settings.title}
      </h1>
      <Suspense>
        <Settings />
      </Suspense>
    </div>
  );
}

async function Settings() {
  const user = await requireUser();
  return (
    <SettingsTabs
      panels={{
        general: (
          <>
            <DisplayNameSetting name={user.name} googleName={user.googleName} />
            <KeepScreenOnSetting />
            <EmojiShowerSetting />
          </>
        ),
        notifications: <NotificationSettings />,
        apps: (
          <ConnectedApps
            apps={listConnectedApps(getDb(), user.id)}
            mcpUrl={mcpResource()}
          />
        ),
        // Only an admin edits the sections (#201).
        admin: user.admin ? <StoreSectionsSetting /> : undefined,
      }}
    />
  );
}
