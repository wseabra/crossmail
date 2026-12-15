import { createApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const { app } = createApp(config);

app.listen(config.port, () => {
  console.log(`\nCrossMail MCP (100% Read-Only) rodando em ${config.baseUrl}`);
  console.log(`  Dashboard:    ${config.baseUrl}`);
  console.log(`  MCP Endpoint: ${config.baseUrl}/mcp`);
  console.log(`  Provider:     ${config.mailProvider.toUpperCase()}${config.mailProvider === "mock" ? " (dados demo carregados)" : ""}\n`);
});
