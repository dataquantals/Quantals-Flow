import { components, internal } from "./_generated/api";
import { env } from "./_generated/server";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { setupGoogle } from "@convex-dev/auth/methods/google/server";
import { setupUsernamePasskey } from "@convex-dev/auth/methods/username-passkey/server";

const auth = setupConvexAuth({ component: components.auth });
export const { signOut, refreshSession, isAuthenticated } = auth;

const configuredOrigins = (
  env.PASSKEY_ORIGIN ||
  env.SITE_URL ||
  "http://localhost:12000"
)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const allowedOrigins = Array.from(
  new Set([
    ...configuredOrigins,
    "http://localhost:12000",
    "http://127.0.0.1:12000",
  ])
);

export const {
  startSignInWithGoogle,
  completeSignInWithGoogle,
} = setupGoogle(auth, {
  component: components.authGoogle,
  allowedRedirectOrigins: allowedOrigins,
}).attachUserCallbacks({
  createUser: internal.users.createUser,
});

export const {
  startSignInWithUsernamePasskey,
  startAutofillSignInWithUsernamePasskey,
  finishSignUpWithUsernamePasskey,
  finishSignInWithUsernamePasskey,
  listPasskeys,
  renamePasskey,
  startAddPasskey,
  verifyAddPasskey,
  finishAddPasskey,
  startRemovePasskey,
  finishRemovePasskey,
} = setupUsernamePasskey(auth, {
  component: components.authPasskey,
  usernameComponent: components.authUsername,
  rpId: env.PASSKEY_RP_ID ?? "localhost",
  origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
  rpName: "QuantalFlow",
}).attachUserCallbacks({
  createUser: internal.users.createUser,
});
