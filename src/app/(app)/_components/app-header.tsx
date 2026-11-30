import Link from "next/link";
import { copy } from "@/copy";
import { requireUser } from "@/lib/session";
import { SyncStarter } from "../sync-starter";
import { InboxMenu } from "./inbox-menu";
import { SyncStatus } from "./sync-status";
import { UserMenu } from "./user-menu";

/**
 * The top bar: the app name, sync status, the bell with the notifications
 * (#214), and the avatar with the menu of the user (Settings, Sign out).
 */
export async function AppHeader() {
  const user = await requireUser();
  return (
    <>
      <SyncStarter userId={user.id} />
      <HeaderFrame>
        <SyncStatus />
        <InboxMenu />
        <UserMenu name={user.name} email={user.email} image={user.image} />
      </HeaderFrame>
    </>
  );
}

/** The bar without the user, while the session loads. */
export function HeaderFrame({ children }: { children?: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-canvas/95 pt-[env(safe-area-inset-top)] backdrop-blur">
      <div className="flex min-h-14 items-center justify-between gap-4 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]">
        <Link
          href="/"
          className="rounded-sm text-lg font-bold tracking-tight whitespace-nowrap"
        >
          {copy.app.name}
        </Link>
        <div className="flex items-center gap-3">{children}</div>
      </div>
    </header>
  );
}
