import { describe, expect, test } from "bun:test";
import { createFlowTestHarness, MemoryKvStore } from "@waniwani/sdk/mcp";
import { createQuoteFlow, type Lead, type QuoteServices } from "../src/flow.ts";

const HOME = { address: "5 quai de la republique saintes", homeType: "flat", surfaceM2: 50, occupancy: "tenant" };

async function setup(overrides: Partial<QuoteServices> = {}, shared?: ReturnType<typeof createQuoteFlow>, store = new MemoryKvStore<any>()) {
	const leads: Lead[] = [];
	const lookups: string[] = [];
	const services: Partial<QuoteServices> = {
		findAddress: async (text) => {
			lookups.push(text);
			// The label finds itself again, as it does on the real service.
			const label = /saintes/i.test(text) ? "5 Quai de la République 17100 Saintes" : text;
			return { status: "found", place: { label, lat: 45.7, lon: -0.6 } };
		},
		checkFlood: async () => ({ status: "inside", station: "Saintes [Pont-Palissy]" }),
		saveLead: async (lead) => void leads.push(lead),
		...overrides,
	};
	const flow = shared ?? createQuoteFlow({ services, store });
	const chat = await createFlowTestHarness(flow, { stateStore: store as any });
	return { chat, leads, lookups, flow, store };
}

const text = (r: any): string => r.question ?? r.questions?.map((q: any) => `${q.question} ${q.context ?? ""}`).join(" ") ?? "";
const asks = (r: any): string[] => (r.field ? [r.field] : (r.questions ?? []).map((q: any) => q.field));

describe("the whole quote", () => {
	test("goes from an opening message to a saved lead", async () => {
		const { chat, leads } = await setup();
		let r = await chat.start("quote", HOME);
		expect(asks(r)).toEqual(["confirmed"]);
		expect(text(r)).toContain("5 Quai de la République 17100 Saintes, flat, 50 m², tenant");

		r = await chat.continueWith({ confirmed: true });
		expect(asks(r)).toEqual(["cover"]);
		expect(text(r)).toContain("inside a flood outline");
		expect(text(r)).toContain("Saintes [Pont-Palissy]");
		expect(text(r)).toContain("€10.50"); // 600 + 9 × 50 cents
		expect(text(r)).toContain("€14.00");
		expect(text(r)).toContain("€18.50");

		r = await chat.continueWith({ cover: "standard" });
		expect(asks(r)).toEqual(["wantsContact"]);
		expect(text(r)).toContain("€14.00 a month");

		r = await chat.continueWith({ wantsContact: true });
		expect(asks(r)).toEqual(["email"]);
		r = await chat.continueWith({ email: "sam@example.com" });
		expect(r.status).toBe("complete");
		expect(leads).toEqual([
			{ address: "5 Quai de la République 17100 Saintes", cover: "standard", monthly: "€14.00", email: "sam@example.com" },
		]);
	});

	test("asks only for what is missing", async () => {
		const { chat } = await setup();
		const r = await chat.start("quote", { address: HOME.address, homeType: "flat" });
		expect(asks(r)).toEqual(["surfaceM2", "occupancy"]);
	});

	test("ends without an email when the user says no", async () => {
		const { chat, leads } = await setup();
		await chat.start("quote", HOME);
		await chat.continueWith({ confirmed: true });
		await chat.continueWith({ cover: "essential" });
		const r = await chat.continueWith({ wantsContact: false });
		expect(r.status).toBe("complete");
		expect(leads).toEqual([]);
	});
});

describe("answers only count for what was on screen", () => {
	test("nothing the user must decide can be filled in advance", async () => {
		const { chat, leads } = await setup();
		await chat.start("quote", HOME);
		const { chat: early } = await setup();
		const r = await early.start("quote", { address: HOME.address });
		expect(r.status).toBe("interrupt");
		const next = await early.continueWith({
			homeType: "flat", surfaceM2: 50, occupancy: "tenant",
			confirmed: true, cover: "extended", wantsContact: true, email: "sam@example.com",
		});
		expect(asks(next)).toEqual(["confirmed"]);
		expect(next.decodedState?.state).not.toHaveProperty("cover");
		expect(next.decodedState?.state).not.toHaveProperty("email");
		expect(leads).toEqual([]);
	});

	test("the model cannot write the fields the server computes", async () => {
		const { chat } = await setup();
		const forged = { place: { lat: 1, lon: 2 }, confirmedFor: "x", coverFor: "x", contactFor: "x", flood: "outside", floodStation: "x" };
		const first = await chat.start("quote", { address: HOME.address });
		for (const field of Object.keys(forged)) expect(Object.keys((first as any).fields ?? {})).not.toContain(field);
		await chat.continueWith({ homeType: "flat", surfaceM2: 50, occupancy: "tenant", ...forged });
		const r = await chat.continueWith({ confirmed: true, ...forged });
		expect(r.decodedState?.state).toMatchObject({ place: { lat: 45.7, lon: -0.6 }, flood: "inside", floodStation: "Saintes [Pont-Palissy]" });
		expect(text(r)).toContain("inside a flood outline");
	});

	for (const how of ["resetWith", "continueWith"] as const) {
		test(`a new size after the prices asks to confirm again (${how})`, async () => {
			const { chat } = await setup();
			await chat.start("quote", HOME);
			await chat.continueWith({ confirmed: true });
			await chat.continueWith({ cover: "standard" });
			let r = await chat[how]({ surfaceM2: 100, wantsContact: true, confirmed: true, cover: "standard" });
			expect(asks(r)).toEqual(["confirmed"]);
			expect(text(r)).toContain("100 m²");
			r = await chat.continueWith({ confirmed: true });
			expect(asks(r)).toEqual(["cover"]);
			expect(text(r)).toContain("€18.50"); // standard: 950 + 9 × 100 cents
			r = await chat.continueWith({ cover: "standard" });
			expect(asks(r)).toEqual(["wantsContact"]);
		});

		test(`another cover while leaving an email shows the new price first (${how})`, async () => {
			const { chat, leads } = await setup();
			await chat.start("quote", HOME);
			await chat.continueWith({ confirmed: true });
			await chat.continueWith({ cover: "essential" });
			await chat.continueWith({ wantsContact: true });
			const r = await chat[how]({ cover: "extended", email: "sam@example.com" });
			expect(asks(r)).toEqual(["wantsContact"]);
			expect(text(r)).toContain("extended cover");
			expect(text(r)).toContain("€18.50");
			expect(leads).toEqual([]);
		});
	}

	test("saying no to the summary asks what to change, then confirms again", async () => {
		const { chat } = await setup();
		await chat.start("quote", HOME);
		let r = await chat.continueWith({ confirmed: false });
		expect(asks(r)).toEqual(["changes"]);
		r = await chat.continueWith({ changes: "it is a house", homeType: "house" });
		expect(asks(r)).toEqual(["confirmed"]);
		expect(text(r)).toContain("house");
	});

	test("repeating the address in the user's words does not restart the quote", async () => {
		const { chat } = await setup();
		await chat.start("quote", HOME);
		const r = await chat.continueWith({ confirmed: true, address: HOME.address });
		expect(asks(r)).toEqual(["cover"]);
	});
});

describe("bad answers and services that are down", () => {
	test("an address in several towns is asked again with the options", async () => {
		const { chat } = await setup({
			findAddress: async () => ({ status: "several", options: ["12 Rue de la Paix 33200 Bordeaux", "12 Rue de la Paix 44000 Nantes"] }),
		});
		const r: any = await chat.start("quote", { ...HOME, address: "12 rue de la paix" });
		expect(asks(r)).toEqual(["address"]);
		expect(r.context).toContain("Bordeaux");
		expect(r.context).toContain("Nantes");
	});

	test("wrong types are asked again", async () => {
		const { chat } = await setup();
		await chat.start("quote", { address: HOME.address });
		let r = await chat.continueWith({ homeType: "castle", surfaceM2: "fifty", occupancy: "tenant" });
		expect(r.status).toBe("interrupt");
		expect(asks(r)).toContain("homeType");
		r = await chat.continueWith({ homeType: "flat" });
		expect(asks(r)).toEqual(["surfaceM2"]);
		r = await chat.continueWith({ surfaceM2: 50 });
		expect(asks(r)).toEqual(["confirmed"]);
		r = await chat.continueWith({ confirmed: "maybe" });
		expect(asks(r)).toEqual(["confirmed"]);
		await chat.continueWith({ confirmed: true });
		r = await chat.continueWith({ cover: "platinum" });
		expect(asks(r)).toEqual(["cover"]);
		await chat.continueWith({ cover: "standard" });
		await chat.continueWith({ wantsContact: true });
		r = await chat.continueWith({ email: "sam at example" });
		expect(asks(r)).toEqual(["email"]);
	});

	test("the quote still works when the address service is down, and says so", async () => {
		let floodCalls = 0;
		const { chat } = await setup({
			findAddress: async () => ({ status: "unavailable" }),
			checkFlood: async () => (floodCalls++, { status: "outside" }),
		});
		let r = await chat.start("quote", HOME);
		expect(text(r)).toContain("has not been checked");
		r = await chat.continueWith({ confirmed: true });
		expect(text(r)).toContain("could not be checked");
		expect(floodCalls).toBe(0);
		r = await chat.continueWith({ cover: "standard" });
		expect(text(r)).toContain("Someone must check the address");
	});

	test("being outside the map is never called safe", async () => {
		const { chat } = await setup({ checkFlood: async () => ({ status: "outside" }) });
		await chat.start("quote", HOME);
		const r = await chat.continueWith({ confirmed: true });
		expect(text(r)).toContain("does not prove the home cannot flood");
	});
});

test("two people quoting at the same moment keep their own answers", async () => {
	const slowFirst: QuoteServices["findAddress"] = async (t) => {
		await Bun.sleep(t.startsWith("1 ") ? 40 : 5);
		return { status: "found", place: { label: t, lat: t.startsWith("1 ") ? 1 : 2, lon: 0 } };
	};
	const a = await setup({ findAddress: slowFirst });
	const b = await setup({}, a.flow, a.store);
	const [ra, rb] = await Promise.all([
		a.chat.start("quote", { ...HOME, address: "1 rue A", surfaceM2: 40 }),
		b.chat.start("quote", { ...HOME, address: "2 rue B", surfaceM2: 80 }),
	]);
	expect(ra.decodedState?.state).toMatchObject({ address: "1 rue A", surfaceM2: 40, place: { lat: 1 } });
	expect(rb.decodedState?.state).toMatchObject({ address: "2 rue B", surfaceM2: 80, place: { lat: 2 } });
});
