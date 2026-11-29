import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { copy } from "@/copy";
import { requireUser } from "@/lib/session";
import { SectionEditor } from "./section-editor";

export const metadata: Metadata = {
  title: copy.app.pageTitle(copy.sections.title),
};

/**
 * The store sections: add, rename, change the hints, delete. Only for an
 * admin (#201): another user gets the not-found page.
 */
export default function SectionsPage() {
  return (
    <Suspense>
      <AdminOnly>
        <div className="mx-auto flex w-full max-w-xl flex-col gap-6 py-6">
          <Link
            href="/settings#admin"
            className="-ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-md pr-2 font-medium text-accent"
          >
            <wa-icon suppressHydrationWarning name="chevron-left"></wa-icon>
            {copy.sections.back}
          </Link>
          <SectionEditor />
        </div>
      </AdminOnly>
    </Suspense>
  );
}

/**
 * Shows its children only to an admin. It sends a guest to sign in. With
 * Cache Components, the shell streams first: thus the status stays 200, and
 * the not-found page replaces the content.
 */
async function AdminOnly({ children }: { children: ReactNode }) {
  const user = await requireUser();
  if (!user.admin) notFound();
  return children;
}
