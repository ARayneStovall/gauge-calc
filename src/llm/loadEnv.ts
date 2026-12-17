// Loads the project's .env (gitignored) into process.env. Imported before the
// Gemini client is built, since the client reads GEMINI_API_KEY as soon as
// its module loads. Every way of running the app goes through that import, so
// none of them depend on the key also being exported from a shell profile.
// A variable that's already set wins over .env, and a missing file is normal:
// the deployed backend gets its key from Render instead.
import { fileURLToPath } from "url";

try {
    process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
} catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
}
