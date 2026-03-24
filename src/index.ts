import { createServer } from "node:http";
import dotenv from "dotenv";
import { createApp } from "./app.js";

dotenv.config();

const { app, config, keyPool } = createApp(process.env);
const processKeepalive = setInterval(() => {}, 60_000);
const server = createServer(app);

server.listen(config.port, config.host, () => {
  const summary = keyPool.getHealthSummary();
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: "startup",
      host: config.host,
      port: config.port,
      address: server.address(),
      listening: server.listening,
      mcpPath: config.mcpPath,
      totalKeys: summary.totalKeys,
      availableKeys: summary.availableKeys
    })
  );
});

server.on("close", () => {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: "server_close"
    })
  );
});

process.on("SIGINT", () => {
  clearInterval(processKeepalive);
  server.close(() => process.exit(0));
});

process.on("SIGTERM", () => {
  clearInterval(processKeepalive);
  server.close(() => process.exit(0));
});
