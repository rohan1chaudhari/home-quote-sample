import { expect, test } from "bun:test";
import { findAddress } from "../src/address.ts";
import { checkFlood } from "../src/flood.ts";

const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const place = (label: string, score: number, citycode: string, type = "housenumber") => ({
	geometry: { coordinates: [-0.6, 45.7] },
	properties: { label, score, citycode, type },
});

test("a clear match is found, with latitude and longitude the right way round", async () => {
	const result = await findAddress("x", reply({ features: [place("A", 0.96, "17415"), place("B", 0.6, "33063")] }));
	expect(result).toEqual({ status: "found", place: { label: "A", lat: 45.7, lon: -0.6 } });
});

test("a high score shared by several towns is not a match", async () => {
	// Scores returned for "12 rue de la paix" on 2026-12-25.
	const result = await findAddress("x", reply({ features: [place("Cherbourg", 0.98, "50129"), place("Bordeaux", 0.979, "33063"), place("Nantes", 0.976, "44109")] }));
	expect(result).toEqual({ status: "several", options: ["Cherbourg", "Bordeaux", "Nantes"] });
});

test("a street without a number, a weak match or nothing is not found", async () => {
	expect(await findAddress("x", reply({ features: [place("Quai", 0.95, "1", "street")] }))).toEqual({ status: "not_found", closest: "Quai" });
	expect(await findAddress("x", reply({ features: [place("Far", 0.6, "1")] }))).toEqual({ status: "not_found", closest: "Far" });
	expect(await findAddress("x", reply({ features: [] }))).toEqual({ status: "not_found" });
	expect(await findAddress("x", reply({}, 400))).toEqual({ status: "not_found" });
});

test("a service that is down is reported, not mistaken for an answer", async () => {
	const broken = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
	const holidayPage = (async () => new Response("<html>closed</html>")) as unknown as typeof fetch;
	for (const fetcher of [broken, holidayPage, reply({}, 503)]) {
		expect(await findAddress("x", fetcher)).toEqual({ status: "unavailable" });
		expect(await checkFlood({ lat: 1, lon: 2 }, fetcher)).toEqual({ status: "unavailable" });
	}
});

test("the flood map is asked with latitude first", async () => {
	let url = "";
	await checkFlood({ lat: 45.7, lon: -0.6 }, (async (u: string) => { url = u; return new Response('{"features":[]}'); }) as unknown as typeof fetch);
	expect(new URL(url).searchParams.get("cql_filter")).toBe("INTERSECTS(the_geom,POINT(45.7 -0.6))");
});
