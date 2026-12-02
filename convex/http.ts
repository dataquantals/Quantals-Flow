import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";

const http = httpRouter();

// Convex Auth 2.0 Google OAuth callback is mounted automatically at
// `/oauth/google/callback` via `httpPrefix: "/oauth/google"` in convex/convex.config.ts.
http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(async () => {
    return new Response(JSON.stringify({ ok: true, auth: "convex-auth-2.0" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

export default http;
