# Home insurance quote sample

A home insurance quote that runs inside an AI assistant, built on the open-source [`@waniwani/sdk`](https://github.com/WaniWani-AI/sdk). You describe your home in a chat. It checks the address and the national flood map, shows prices and offers a follow-up.

**The insurer, covers and prices are made up. The address and flood checks are real.** They use free French government services and need no key. Nothing is saved or sent to an insurer.

## Try it

Needs [Bun](https://bun.sh).

```bash
bun install
bun test            # 21 tests, no network
bun run check:live  # 4 addresses against the real services
```

To talk to it in Claude Code, run this from the folder:

```bash
claude mcp add home-quote -- bun "$PWD/src/server.ts"
```

Then ask: *"I rent a 50 m² flat at 5 quai de la république, Saintes. What would home insurance cost?"* Remove it with `claude mcp remove home-quote`.

## What it does

1. Asks only for what you haven't said: address, flat or house, size, own or rent.
2. Finds the address and asks you to confirm the details.
3. Checks the flood map, then shows three covers with prices.
4. States the quote, asks if you want to be contacted, and only then asks for an email.

## Choices worth a look

- **A "yes" counts only for what was on screen.** The assistant can change an earlier answer at any time. Each confirmation is stored with the details it was given for, so a new size means confirming again and seeing new prices. See `homeKey` in [`src/flow.ts`](src/flow.ts).
- **A confident match can still be wrong.** "12 rue de la paix" scores 98% in Cherbourg, and about the same in Bordeaux and Nantes. When towns tie, it asks.
- **"Not on the map" is not "safe".** The flood map only covers monitored rivers, and the answer says so.
- **A service that is down doesn't block the quote.** It says what was not checked and that someone must check the address.
- **Facts, not advice.** The assistant is told not to recommend a cover.

## Limits

- Answers are kept in memory, so restarting the server loses quotes in progress. A real deployment needs a shared store.
- Homes without a street number are not accepted.
- The flood map is VIGInond. A real insurer would use more than one source.
- Text only, with no visual cards.

## Files

| File | What it holds |
| --- | --- |
| `src/flow.ts` | The conversation: questions, order, corrections |
| `src/address.ts`, `src/flood.ts` | The two government services |
| `src/pricing.ts` | Made-up covers and prices |
| `src/server.ts` | The server an assistant connects to |

## Licence

[Apache 2.0](LICENSE). An independent sample, not affiliated with Waniwani.
