import { Suspense } from "react";
import { UsersProvider } from "@/client/users";
import { copy } from "@/copy";
import { ServiceWorker } from "../service-worker";
import { SessionRefresh } from "../session-refresh";
import { AppBadgeClearer } from "./_components/app-badge";
import { AppHeader, HeaderFrame } from "./_components/app-header";
import { WakeLockKeeper } from "./_components/keep-screen-on";
import { ListIndex } from "./_components/list-index";
import { MediaOnly, WIDE } from "./_components/media-only";
import { Toaster } from "./_components/toaster";

// The signed-in shell. On a phone, one column: `/` is the lists, and
// `/lists/[id]` is one list. On a large screen, the lists are a sidebar
// beside the open list.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-dvh flex-col">
      {/* One read of the users for all the rows (#183). */}
      <UsersProvider>
        <SessionRefresh />
        {/* "Keep screen on" (#20): holds the lock on every page. */}
        <WakeLockKeeper />
        {/* The app icon badge (#161): cleared when the app shows. */}
        <AppBadgeClearer />
        {/* usePathname() reads the request, thus it needs a boundary. */}
        <Suspense>
          <ServiceWorker />
        </Suspense>
        <Suspense fallback={<HeaderFrame />}>
          <AppHeader />
        </Suspense>
        <div className="flex flex-1 lg:grid lg:grid-cols-[22rem_1fr]">
          <aside
            aria-label={copy.lists.sidebar}
            className="hidden border-r border-line px-4 py-6 lg:block"
          >
            {/* Not on a phone: there it is hidden (#183). */}
            <MediaOnly query={WIDE}>
              <ListIndex headingLevel={2} />
            </MediaOnly>
          </aside>
          {/* --main-pb: the add bar of a list cancels it, to sit at the bottom. */}
          <main className="flex w-full flex-1 flex-col pr-[max(1rem,env(safe-area-inset-right))] pb-(--main-pb) pl-[max(1rem,env(safe-area-inset-left))] [--main-pb:max(1.5rem,env(safe-area-inset-bottom))] lg:px-10">
            {children}
          </main>
        </div>
        <Toaster />
      </UsersProvider>
    </div>
  );
}
