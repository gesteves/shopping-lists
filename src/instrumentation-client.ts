import { z } from "zod";

// The CSP has no 'unsafe-eval'. Without this, Zod tries `new Function` one
// time on each page, and the browser reports a violation.
z.config({ jitless: true });
