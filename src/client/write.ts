// The writes of the app (#184). A local write can fail, for example when
// the disk is full. Each write of the UI goes through write(): it shows a
// toast and sends the error to the server log.
import { copy } from "@/copy";
import type { ClientLogArea } from "@/shared/client-log";
import { reportError } from "./report";
import { mutate, type OpRequest } from "./sync";
import { showToast } from "./toasts";

/**
 * Do the ops in order. If one fails, the other ops stop, a toast tells the
 * user, and reportError sends the error. Gives false on a failure. It never
 * throws.
 */
export async function write(
  requests: OpRequest | readonly OpRequest[],
  options: { area?: ClientLogArea; message?: string } = {},
): Promise<boolean> {
  const all: readonly OpRequest[] = Array.isArray(requests)
    ? requests
    : [requests as OpRequest];
  try {
    for (const request of all) await mutate(request);
    return true;
  } catch (error) {
    console.error(error);
    reportError(options.area ?? "write", error);
    showToast({ message: options.message ?? copy.toasts.writeFailed });
    return false;
  }
}

/** Show `message` in a toast with an Undo button that writes `ops`. */
export function showUndo(message: string, ...ops: OpRequest[]): void {
  showToast({
    message,
    action: {
      label: copy.common.undo,
      run: async () => {
        await write(ops);
      },
    },
  });
}
