/** Made-up covers and prices. A real build would call the insurer's own API. */

export const HOME_TYPES = ["flat", "house"] as const;
export const OCCUPANCIES = ["owner", "tenant"] as const;
export const COVERS = ["essential", "standard", "extended"] as const;

export type Cover = (typeof COVERS)[number];

export type Home = {
	homeType: (typeof HOME_TYPES)[number];
	occupancy: (typeof OCCUPANCIES)[number];
	surfaceM2: number;
};

export const COVER_DETAILS: Record<Cover, string> = {
	essential: "fire, water damage, natural disasters including floods, and liability",
	standard: "essential, plus theft and broken windows",
	extended: "standard, plus electrical damage and garden equipment",
};

const BASE_CENTS: Record<Cover, number> = {
	essential: 600,
	standard: 950,
	extended: 1400,
};

export function monthlyPriceCents(home: Home, cover: Cover): number {
	const perM2 = home.homeType === "house" ? 14 : 9;
	const owner = home.occupancy === "owner" ? 1.15 : 1;
	return Math.round((BASE_CENTS[cover] + perM2 * home.surfaceM2) * owner);
}

export const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;
