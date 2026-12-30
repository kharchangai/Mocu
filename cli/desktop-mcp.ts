import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDesktopMcpServer } from './desktop-mcp-tools';

const server = createDesktopMcpServer();
void server.connect(new StdioServerTransport()).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Could not start the Mocu MCP server.');
  process.exitCode = 1;
});
