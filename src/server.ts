import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createQuoteFlow } from "./flow.ts";

const server = new McpServer({ name: "home-quote-sample", version: "0.1.0" });

const flow = createQuoteFlow({
	services: {
		// stdout carries the MCP messages, so notes go to stderr. No email in logs.
		saveLead: async ({ cover, monthly }) =>
			console.error(`Demo lead: ${cover} cover at ${monthly} a month. Not sent anywhere.`),
	},
});

await flow.register(server);
await server.connect(new StdioServerTransport());
