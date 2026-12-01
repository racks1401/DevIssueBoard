import { createApp } from './app.js';
import { createDatabase } from './db/connection.js';

const port = Number(process.env.PORT ?? 3000);
const db = createDatabase(process.env.DB_PATH);
const app = createApp(db);

app.listen(port, () => {
  console.log(`DevIssueBoard listening on http://localhost:${port}`);
});
