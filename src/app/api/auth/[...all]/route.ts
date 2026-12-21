import { getAuth } from "@/lib/auth";
import { limitBody } from "@/server/json";

/**
 * The largest body, in bytes. Better Auth has no limit, and anyone can call
 * some endpoints (for example, the client registration).
 */
const MAX_AUTH_BYTES = 32_768;

// Better Auth handles all of /api/auth/*.
async function handle(request: Request): Promise<Response> {
  const limited = await limitBody(request, MAX_AUTH_BYTES);
  return limited.ok ? getAuth().handler(limited.data) : limited.response;
}

export { handle as GET, handle as POST };
