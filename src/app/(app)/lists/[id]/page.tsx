import { connection } from "next/server";
import { Suspense } from "react";
import { showerRateFromEnv } from "@/server/emoji-shower";
import { RequireUser } from "../../_components/require-user";
import { ListView } from "./list-view";

/** The list view, with the rate of the emoji shower from the env (#241). */
async function ListViewWithShower() {
  // Read the env at request time, not at build time.
  await connection();
  return <ListView showerPerSecond={showerRateFromEnv()} />;
}

export default function ListPage() {
  return (
    <>
      <Suspense>
        <RequireUser />
      </Suspense>
      {/* usePathname() reads the request, thus it needs a boundary. */}
      <Suspense>
        <ListViewWithShower />
      </Suspense>
    </>
  );
}
