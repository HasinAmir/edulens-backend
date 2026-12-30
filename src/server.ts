import { createApp } from "./app.js";
import { openDatabase } from "./db.js";

const port = Number(process.env.PORT ?? 3000);
const databasePath = process.env.DATABASE_PATH ?? "./data/edulens.db";
const maxNoteLength = Number(process.env.MAX_NOTE_LENGTH ?? 1000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}
if (!Number.isInteger(maxNoteLength) || maxNoteLength < 1) {
  console.error(`Invalid MAX_NOTE_LENGTH: ${process.env.MAX_NOTE_LENGTH}`);
  process.exit(1);
}

const db = openDatabase(databasePath);
const app = createApp({ db, maxNoteLength });

app.listen(port, () => {
  console.log(`EduLens backend listening on http://localhost:${port}`);
  console.log(`Database: ${databasePath}`);
  console.log(`Try: POST /students/demo/updates  then  GET /students/demo/profile`);
});
