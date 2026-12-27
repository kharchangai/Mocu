import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createChatGptServer } from './chatgpt-tools';

const server = createChatGptServer();
void server.connect(new StdioServerTransport()).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Could not start the Mocu MCP server.');
  process.exitCode = 1;
});
