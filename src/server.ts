import { createApp } from "./app.js";
import { createDb } from "./db.js";

const port = Number(process.env.PORT ?? 3000);
const dbFile = process.env.DB_FILE ?? "bank.db";

const app = createApp(createDb(dbFile));
app.listen(port, () => {
  console.log(`Mini Bank API running on http://localhost:${port} (db: ${dbFile})`);
});
