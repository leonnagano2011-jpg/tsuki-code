// Supabase Edge Functions entry point for Forge's sign-in helper. Deploy this folder as a function
// named "forge-signin" with JWT checks off (services and browsers call it without a Supabase login),
// and set FORGE_<SERVICE>_CLIENT_ID / FORGE_<SERVICE>_CLIENT_SECRET as the project's function secrets.
import { handle } from "./forge-signin.js";

Deno.serve((request: Request) => handle(request, Deno.env.toObject()));
