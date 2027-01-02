import { app } from "./app.js";
import { closeDb, startPurgeSchedule } from "./db/runs.js";

// Hosts like Render assign the port via PORT; 3001 remains the local default.
const port = Number(process.env.PORT) || 3001;
const server = app.listen(port, function () {
    console.log(`Server running on port ${port}`);
});
// Old pattern text is cleared at startup and daily, not only after a run.
const purgeTimer = startPurgeSchedule();

// Render sends this when a new version takes over. Without it, Node stops at
// once and cuts off anyone who is partway through a recalculation. Render's free
// plan drops those connections anyway, so the page also retries once.
process.on("SIGTERM", function () {
    console.log("Shutting down once current requests finish");
    // Then lets the last runs finish recording.
    clearInterval(purgeTimer);
    server.close(() => void closeDb().finally(() => process.exit(0)));
});
