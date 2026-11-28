import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { copy } from "@/copy";
import { RequireUser } from "../../_components/require-user";
import { SectionEditor } from "./section-editor";

export const metadata: Metadata = {
  title: copy.app.pageTitle(copy.sections.title),
};

/** The store sections: add, rename, change the hints, delete. */
export default function SectionsPage() {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 py-6">
      <Suspense>
        <RequireUser />
      </Suspense>
      <Link
        href="/settings"
        className="-ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-md pr-2 font-medium text-accent"
      >
        <wa-icon suppressHydrationWarning name="chevron-left"></wa-icon>
        {copy.sections.back}
      </Link>
      <SectionEditor />
    </div>
  );
}
