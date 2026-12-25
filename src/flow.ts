import {
	createFlow,
	END,
	type KvStore,
	MemoryKvStore,
	neverPrefilled,
	redacted,
	START,
} from "@waniwani/sdk/mcp";
import { z } from "zod";
import { type AddressResult, findAddress } from "./address.ts";
import { checkFlood, type FloodResult } from "./flood.ts";
import {
	COVER_DETAILS,
	COVERS,
	type Cover,
	euros,
	HOME_TYPES,
	type Home,
	monthlyPriceCents,
	OCCUPANCIES,
} from "./pricing.ts";

export type Lead = { address: string; cover: Cover; monthly: string; email: string };

export type QuoteServices = {
	findAddress: (text: string) => Promise<AddressResult>;
	checkFlood: (point: { lat: number; lon: number }) => Promise<FloodResult>;
	saveLead: (lead: Lead) => Promise<void>;
};

/**
 * A field only the server writes. The engine drops a `neverPrefilled` value
 * until a question asks for it, and no question ever asks for these.
 */
const serverOnly = neverPrefilled;

const answers = {
	address: z.string().min(1).describe("Street address of the home in France: number, street and town"),
	homeType: z.enum(HOME_TYPES).describe("Whether the home is a flat or a house"),
	surfaceM2: z.number().min(9).max(1000).describe("Living area in square metres"),
	occupancy: z.enum(OCCUPANCIES).describe("Whether the user owns or rents the home"),
	confirmed: neverPrefilled(z.boolean().describe("Whether the user confirmed the home details they were shown")),
	changes: neverPrefilled(z.string().describe("What the user wants to correct, in their words")),
	cover: neverPrefilled(z.enum(COVERS).describe("Cover the user picked after seeing the prices")),
	wantsContact: neverPrefilled(z.boolean().describe("Whether the user agrees to be contacted about this quote")),
	email: redacted(neverPrefilled(z.email().describe("Email for the follow-up, given after agreeing to be contacted"))),
};

const state = {
	...answers,
	/** null when the address service was down and nobody has checked it. */
	place: serverOnly(z.object({ lat: z.number(), lon: z.number() }).nullable()),
	/** The exact details each answer was given for. See `homeKey`. */
	confirmedFor: serverOnly(z.string()),
	coverFor: serverOnly(z.string()),
	contactFor: serverOnly(z.string()),
	flood: serverOnly(z.enum(["inside", "outside", "unavailable"])),
	floodStation: serverOnly(z.string().nullable()),
};

type State = Partial<{ [K in keyof typeof state]: z.infer<(typeof state)[K]> }>;

/**
 * The model may send a new value for an earlier answer on any call. So a "yes"
 * is stored with the details that were on screen, and stops counting as soon as
 * those details change.
 */
const homeKey = (s: State) => JSON.stringify([s.address, s.homeType, s.surfaceM2, s.occupancy]);
const quoteKey = (s: State) => JSON.stringify([homeKey(s), s.cover]);

const homeChanged = (s: State) => s.confirmedFor !== homeKey(s);
const quoteChanged = (s: State) => s.contactFor !== quoteKey(s);

/** The engine does not check the answer to an asked question against its type. */
function mustBe(schema: z.ZodType, message: string) {
	return (value: unknown) => {
		if (!schema.safeParse(value).success) throw new Error(message);
	};
}

const yesOrNo = mustBe(z.boolean(), "Send true or false.");

const home = (s: State): Home => ({
	homeType: s.homeType!,
	occupancy: s.occupancy!,
	surfaceM2: s.surfaceM2!,
});

function floodSentence(s: State): string {
	if (s.flood === "inside") {
		const river = s.floodStation ? ` (river station: ${s.floodStation})` : "";
		return `This address is inside a flood outline on VIGInond, the French state's flood map${river}.`;
	}
	if (s.flood === "outside") {
		return "This address is outside the flood outlines on VIGInond, the French state's flood map. The map only covers monitored rivers, so this does not prove the home cannot flood.";
	}
	return "The flood map could not be checked for this address.";
}

const FACTS_ONLY =
	"Give facts only. Do not recommend a cover or say which one is best, even if asked: offer to explain what each one includes.";

export function createQuoteFlow({
	services = {},
	store = new MemoryKvStore(),
}: { services?: Partial<QuoteServices>; store?: KvStore<any> } = {}) {
	const { findAddress: find, checkFlood: flood, saveLead }: QuoteServices = {
		findAddress,
		checkFlood,
		saveLead: async () => {},
		...services,
	};

	return createFlow({
		id: "home_insurance_quote",
		title: "Home insurance quote (demo)",
		description:
			"Quotes home insurance for an address in France, with a check against the national flood map. Demo: the insurer and the prices are made up.",
		state,
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
	})
		.addNode({
			id: "ask_home",
			label: "Describe the home",
			run: ({ interrupt }) =>
				interrupt(
					{
						address: {
							question: "What is the address of the home (number, street and town)?",
							validate: async (text) => {
								const result = await find(String(text));
								switch (result.status) {
									case "found": {
										const { label, lat, lon } = result.place;
										return { address: label, place: { lat, lon } };
									}
									case "several":
										throw new Error(`Several towns have this address. Ask which one: ${result.options.join("; ")}.`);
									case "not_found":
										throw new Error(
											`This address was not found. Ask for the number, street and town.${result.closest ? ` Closest match: ${result.closest}.` : ""}`,
										);
									case "unavailable":
										// Asking again would loop until the service is back.
										return { place: null };
								}
							},
						},
						homeType: {
							question: "Is it a flat or a house?",
							suggestions: [...HOME_TYPES],
							validate: mustBe(answers.homeType, "Must be flat or house."),
						},
						surfaceM2: {
							question: "How big is it, in square metres?",
							validate: mustBe(answers.surfaceM2, "Must be a number of square metres between 9 and 1000."),
						},
						occupancy: {
							question: "Do you own it or rent it?",
							suggestions: [...OCCUPANCIES],
							validate: mustBe(answers.occupancy, "Must be owner or tenant."),
						},
					},
					{ context: "Ask for whatever is missing in one short, friendly message." },
				),
		})
		.addNode({
			id: "prepare_confirmation",
			hideFromFunnel: true,
			run: ({ state }) => ({ confirmed: undefined, confirmedFor: homeKey(state) }),
		})
		.addNode({
			id: "confirm_home",
			label: "Confirm the home",
			run: ({ state, interrupt }) =>
				interrupt({
					confirmed: {
						question: `Is this right? ${state.address}, ${state.homeType}, ${state.surfaceM2} m², ${state.occupancy}.${state.place ? "" : " (The address service is down, so the address has not been checked.)"}`,
						context:
							"The user has not seen these details yet. Show them and wait for the user's reply. Do not answer for the user, even if they just corrected one of them.",
						validate: yesOrNo,
					},
				}),
		})
		.addNode({
			id: "ask_changes",
			label: "Correct the home",
			run: ({ interrupt }) =>
				interrupt({
					changes: {
						question: "What should I change?",
						context: "Send the corrected address, homeType, surfaceM2 or occupancy together with this answer.",
					},
				}),
		})
		.addNode({
			id: "clear_confirmation",
			hideFromFunnel: true,
			run: () => ({ changes: undefined, confirmed: undefined, confirmedFor: undefined }),
		})
		.addNode({
			id: "check_flood",
			label: "Check the flood map",
			run: async ({ state }) => {
				const result: FloodResult = state.place
					? await flood({ lat: state.place.lat!, lon: state.place.lon! })
					: { status: "unavailable" };
				return {
					flood: result.status,
					floodStation: result.status === "inside" ? result.station : null,
					cover: undefined,
					coverFor: homeKey(state),
				};
			},
		})
		.addNode({
			id: "choose_cover",
			label: "See the prices",
			run: ({ state, interrupt }) => {
				const prices = COVERS.map(
					(cover) => `${cover}: ${euros(monthlyPriceCents(home(state), cover))} a month (${COVER_DETAILS[cover]})`,
				).join("; ");
				return interrupt({
					cover: {
						question: `${floodSentence(state)} It does not change these demo prices. ${prices}. Which cover would you like?`,
						suggestions: [...COVERS],
						context: `Show the flood result and all three prices, then wait for the user to pick. ${FACTS_ONLY}`,
						validate: mustBe(answers.cover, "Must be essential, standard or extended."),
					},
				});
			},
		})
		.addNode({
			id: "prepare_quote",
			hideFromFunnel: true,
			run: ({ state }) => ({ wantsContact: undefined, contactFor: quoteKey(state) }),
		})
		.addNode({
			id: "ask_contact",
			label: "See the quote",
			// The engine returns only "complete" at the end, so the quote is stated here.
			run: ({ state, interrupt }) => {
				const price = euros(monthlyPriceCents(home(state), state.cover!));
				const check = state.place ? "" : " Someone must check the address before this price is final.";
				return interrupt({
					wantsContact: {
						question: `Your demo quote: ${state.cover} cover for ${state.address}, ${price} a month.${check} Would you like someone to contact you about it?`,
						context: "State the quote in full before asking. A no is fine: do not push. This is a demo: do not say that anything will be sent to an insurer.",
						validate: yesOrNo,
					},
				});
			},
		})
		.addNode({
			id: "ask_email",
			label: "Leave an email",
			run: ({ interrupt }) =>
				interrupt({
					email: {
						question: "Which email should we use? (This is a demo: it is not sent anywhere.)",
						validate: mustBe(answers.email, "This does not look like an email address."),
					},
				}),
		})
		.addNode({
			id: "save_lead",
			label: "Lead saved",
			run: async ({ state }) => {
				await saveLead({
					address: state.address!,
					cover: state.cover!,
					monthly: euros(monthlyPriceCents(home(state), state.cover!)),
					email: state.email!,
				});
				return {};
			},
		})
		.addEdge(START, "ask_home")
		.addConditionalEdge("ask_home", ["prepare_confirmation", "confirm_home"], (s) =>
			homeChanged(s) ? "prepare_confirmation" : "confirm_home",
		)
		.addEdge("prepare_confirmation", "confirm_home")
		.addConditionalEdge("confirm_home", ["ask_home", "ask_changes", "check_flood", "choose_cover"], (s) => {
			if (homeChanged(s)) return "ask_home";
			if (!s.confirmed) return "ask_changes";
			return s.coverFor === homeKey(s) ? "choose_cover" : "check_flood";
		})
		.addEdge("ask_changes", "clear_confirmation")
		.addEdge("clear_confirmation", "ask_home")
		.addEdge("check_flood", "choose_cover")
		.addConditionalEdge("choose_cover", ["ask_home", "prepare_quote", "ask_contact"], (s) => {
			if (homeChanged(s)) return "ask_home";
			return quoteChanged(s) ? "prepare_quote" : "ask_contact";
		})
		.addEdge("prepare_quote", "ask_contact")
		.addConditionalEdge("ask_contact", ["ask_home", "choose_cover", "ask_email", END], (s) => {
			if (homeChanged(s)) return "ask_home";
			if (quoteChanged(s)) return "choose_cover";
			return s.wantsContact ? "ask_email" : END;
		})
		.addConditionalEdge("ask_email", ["ask_home", "choose_cover", "save_lead"], (s) => {
			if (homeChanged(s)) return "ask_home";
			return quoteChanged(s) ? "choose_cover" : "save_lead";
		})
		.addEdge("save_lead", END)
		.compile({ store });
}
