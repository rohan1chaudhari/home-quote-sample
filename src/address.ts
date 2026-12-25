/** Address lookup with the French government's free geocoder (no key). */

const GEOCODER = "https://data.geopf.fr/geocodage/search";
const MIN_SCORE = 0.75;
/** Two towns this close in score are a tie: the user has to pick. */
const TIE = 0.05;

export type Place = { label: string; lat: number; lon: number };

export type AddressResult =
	| { status: "found"; place: Place }
	| { status: "several"; options: string[] }
	| { status: "not_found"; closest?: string }
	| { status: "unavailable" };

type Candidate = {
	geometry: { coordinates: [number, number] };
	properties: { label: string; score: number; type: string; citycode: string };
};

export async function findAddress(
	text: string,
	fetcher: typeof fetch = fetch,
): Promise<AddressResult> {
	let candidates: Candidate[];
	try {
		const query = new URLSearchParams({ q: text, limit: "5" });
		const response = await fetcher(`${GEOCODER}?${query}`, {
			signal: AbortSignal.timeout(5000),
		});
		// The geocoder answers 400 to text it cannot search, such as "??".
		if (response.status === 400) return { status: "not_found" };
		if (!response.ok) return { status: "unavailable" };
		candidates = ((await response.json()) as { features: Candidate[] }).features;
	} catch {
		return { status: "unavailable" };
	}

	const best = candidates[0];
	if (!best) return { status: "not_found" };

	const { label, score, type } = best.properties;
	if (type !== "housenumber" || score < MIN_SCORE) {
		return { status: "not_found", closest: label };
	}

	// "12 rue de la paix" scores 0.98 in Cherbourg, but also in Bordeaux and
	// Nantes. A high score is not enough: check that no other town ties with it.
	const tied = candidates.filter(
		(c) => c.properties.type === "housenumber" && score - c.properties.score < TIE,
	);
	if (new Set(tied.map((c) => c.properties.citycode)).size > 1) {
		return { status: "several", options: tied.map((c) => c.properties.label) };
	}

	const [lon, lat] = best.geometry.coordinates;
	return { status: "found", place: { label, lat, lon } };
}
