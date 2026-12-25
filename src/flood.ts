/**
 * Is a point inside a flood outline on VIGInond, the French state's map of
 * areas that flood when a monitored river reaches a given level? (no key)
 */

const MAPS = "https://data.geopf.fr/wfs/ows";

export type FloodResult =
	| { status: "inside"; station: string | null }
	| { status: "outside" }
	| { status: "unavailable" };

type Outlines = { features: { properties: { lbstationhydro: string | null } }[] };

export async function checkFlood(
	{ lat, lon }: { lat: number; lon: number },
	fetcher: typeof fetch = fetch,
): Promise<FloodResult> {
	const query = new URLSearchParams({
		service: "WFS",
		version: "2.0.0",
		request: "GetFeature",
		typeNames: "VIGINOND-DIFFUSION:zip",
		outputFormat: "application/json",
		// Leave the outlines themselves out: they can be several megabytes.
		propertyName: "lbstationhydro",
		count: "1",
		// Latitude first. The other way round is not an error: the service finds
		// no outline, and every home in the country looks safe.
		cql_filter: `INTERSECTS(the_geom,POINT(${lat} ${lon}))`,
	});
	try {
		const response = await fetcher(`${MAPS}?${query}`, {
			signal: AbortSignal.timeout(8000),
		});
		if (!response.ok) return { status: "unavailable" };
		const { features } = (await response.json()) as Outlines;
		const first = features[0];
		return first
			? { status: "inside", station: first.properties.lbstationhydro }
			: { status: "outside" };
	} catch {
		return { status: "unavailable" };
	}
}
