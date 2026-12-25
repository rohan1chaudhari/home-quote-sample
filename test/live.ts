/** Runs the server as an assistant would, against the real government services. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "live-check", version: "0" });
await client.connect(new StdioClientTransport({ command: "bun", args: [`${import.meta.dir}/../src/server.ts`] }));

const { tools } = await client.listTools();
console.log(`Tool: ${tools.map((t) => t.name).join(", ")}\n`);

async function quote(address: string, expected: string) {
	let sessionId: string | undefined;
	const call = async (args: Record<string, unknown>) => {
		const result: any = await client.callTool({ name: "home_insurance_quote", arguments: { ...args, ...(sessionId ? { sessionId } : {}) } });
		const content = JSON.parse(result.content[0].text);
		sessionId = content.sessionId ?? sessionId;
		return content;
	};
	const started = performance.now();
	await call({ action: "start", intent: "home insurance quote" });
	let r = await call({ action: "continue", stateUpdates: { address, homeType: "flat", surfaceM2: 50, occupancy: "tenant" } });
	if (r.field === "confirmed") r = await call({ action: "continue", stateUpdates: { confirmed: true } });
	const said = `${r.question} ${r.context ?? ""}`;
	const ok = said.includes(expected);
	console.log(`${ok ? "PASS" : "FAIL"} ${address} (${Math.round(performance.now() - started)} ms)\n     ${said.split(" It does not change")[0]}\n`);
	return ok;
}

const results = [
	await quote("5 quai de la republique, Saintes", "inside a flood outline"),
	await quote("1 place Bellecour, Lyon", "outside the flood outlines"),
	await quote("12 rue de la paix", "Several towns"),
	await quote("quai de la rapee paris", "was not found"),
];
await client.close();
process.exit(results.every(Boolean) ? 0 : 1);
