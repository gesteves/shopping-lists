import Link from "next/link";
import { copy } from "@/copy";

// The section editor for a user who is not an admin (#201).
export default function SectionsNotFound() {
  return (
    <div className="grid flex-1 place-items-center py-6">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <p className="text-lg text-ink-muted">{copy.notFound.message}</p>
        <Link href="/" className="font-medium text-accent">
          {copy.notFound.home}
        </Link>
      </div>
    </div>
  );
}
