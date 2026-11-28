import type { AuthContext } from "../modules/auth/types.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by the requireAuth middleware once the session and user are verified. */
      auth?: AuthContext;
    }
  }
}

export {};
