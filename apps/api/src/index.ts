import { serve } from "@hono/node-server";
import { createNodeApp } from "./node-app.js";

const port = Number(process.env.PORT ?? 4020);
const app = createNodeApp();

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`ink402 API listening on http://localhost:${info.port}`);
});
