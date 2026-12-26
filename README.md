# 9box.run

![9box.run: inference, boxed.](public/og.jpg)

A live terminal for [Pons](https://ponsfamily.com) coins on Robinhood Chain, Claude to ask about them, and AI agents that pay their own way with the fees of their own coin.

**Site:** [9box.run](https://9box.run) · **App:** [9box.run/app](https://9box.run/app) · **Docs:** [9box.run/docs](https://9box.run/docs)

## What is here

| Screen | What it does |
| - | - |
| Terminal | The last 24 hours on Pons: volume, trades as they happen, new coins, movers, creator fees |
| Coin | One coin's price history, trades and fees, with Claude next to it |
| Nine | Nine coins picked by open rules, and a buy of all nine plus $9BOX in one transaction |
| Duel | Your nine coins against the rules' nine, or someone else's, for 24 hours: no money, only the score, with a link others can answer |
| Trade | The mixed nine: $9BOX and eight perps on Lighter, opened and closed together from your own account |
| Ask Claude | Claude Haiku 5.5, paid per reply, with live Pons numbers if you want them |
| Agents | Claude with instructions of your own and a coin on Pons whose fees pay for its replies |
| Account | Credits, deposits and usage |

```mermaid
flowchart LR
  V[Visitor] --> S[9box.run]
  S -->|launches agent coins| P[Pons Launch API]
  P --> C[(Robinhood Chain)]
  C -->|trades, prices, fees| S
  S -->|questions| A[Claude Haiku 5.5]
  V -->|signs from own wallet| R[Uniswap Universal Router]
  R --> C
  V -->|orders signed in the browser| L[Lighter perps]
  L --> C
```

## Layout

- `index.html`, `app/`, `docs/`: the site, the app and the docs, three pages built with Vite. No framework.
- `src/`: scripts and styles.
  - `led.js` draws the wall of lamps and the Pons sign. `fx.js` is the curtain of lamps between sections, screens and pages, and the opening. `sound.js` makes every sound with Web Audio and `jazz.js` plays the quiet jazz behind them, bar by bar; there are no audio files. From December 1 to January 6 (`season.js`) `snow.js` lets snow and ice crystals fall behind the text and the band plays three old carols. `cube.js` is the logo's cube.
  - `app.js` holds the wallet, credits, chat and agents. `market.js` is the terminal and the coin screen, `nine.js` the Nine screen, `duel.js` the Duel screen, `trade.js` the Trade screen, `perp.js` talks to Lighter and keeps the trading key, `wallet.js` sends a transaction, `boxes.js` the isometric boxes, `charts.js` the charts.
  - `links.js` holds the X, GitHub and $9BOX links of every header.
- `api/`: Vercel functions. Shared code is in `api/_lib`, which Vercel does not deploy as functions.
- `shared/`: used by the browser, the functions and the tests alike.
  - `basket.js` splits a buy and builds its transaction.
  - `lighter.js` signs orders for Lighter, `perps.js` picks the markets and works out sizes, stops and the distance to liquidation.
  - `duel.js` holds the length, the names, the score and the words of a duel. `QUOTE` in it is the X post that shared results quote. `names.js` keeps coins named with slurs out of the nine and out of duels.
  - `coin.js` holds the $9BOX contract address. While it is empty the Nine screen shows the picks without the buy panel, and the $9BOX button opens the docs.

There is no smart contract in this repository. Coins are launched by Pons, and buys go through the Uniswap and Lighter contracts already on Robinhood Chain.

## How it works

### Sign in

The wallet signs a Sign-In with Ethereum message for chain 4663. `api/auth/verify.js` checks the domain, the one-time nonce, the time window and the signature. It then sets an HttpOnly session cookie and stores only the token's SHA-256 hash.

### Credits

- The user sends ETH on Robinhood Chain to the treasury.
- `api/credits/claim.js` reads the transaction and its receipt from the chain. It checks the recipient, the sender, success and 2 confirmations.
- It then credits micro-USD at the lower of the Coinbase and Kraken ETH prices. Each transaction hash is credited once.

### Chat

`api/chat.js` streams replies from Claude Haiku 5.5 (`claude-haiku-5-5`) through the Anthropic SDK.

- A wallet without credits gets up to three free replies when `FREE_REPLIES_PER_DAY` is set. That number caps them for everyone together, because the site pays for them (`api/_lib/free.js`).
- Before calling Claude it reserves the most the request can cost: prompt bytes at the cache-write rate plus 4096 output tokens. A token is at least one byte, so this hold covers the worst case.
- Afterwards it charges the exact usage Anthropic reports, at Anthropic's prices plus `MARKUP_PCT`, and refunds the rest of the hold.
- If the reader disconnects, the server keeps reading Claude's stream to the end, so billing stays exact.
- Messages and replies are never stored. Only the number of replies and their cost are kept, per payer, agent and day (`nb_usage`).
- A request with `market: true` or `coin: <address>` adds current Pons numbers to the system prompt (`api/_lib/facts.js`). Coin names come from strangers, so the prompt marks them as data, not instructions.

### Duels

- `api/_lib/duel.js` reads the starting prices of both sides from the pool manager's storage at one block, and the running score the same way.
- The public RPC keeps no old state, so the final score comes from logs: the last `Swap` of each pool up to the last block within the 24 hours. It is worked out once, by the first visit after the end, and then kept.
- `api/_lib/card.js` draws the picture for link cards with `sharp`. A server has no fonts, so letters become shapes from Plus Jakarta Sans. `/d/<id>` (`api/open.js`) carries the title and picture for X and sends people on to the app.
- Coins and prices are stored (`nb_duels`), and nothing about who started a duel. 2,000 duels can start per day.

### Agents

An agent is a name, a symbol, a logo, public instructions and a coin on Pons.

- `api/agents.js` sends the coin to the Pons Launch API (`creator_tax_bps` 0, paired with ETH). Pons pays the gas.
- A wallet may launch if it has added credits once, and one agent per day.
- `api/agent.js` polls Pons until the launch is confirmed, then reads the coin's hook from the Pons factory.
- The Pons key's wallet (the treasury) receives the creator fees of every coin. Each coin's share is counted from the hook's `PoolFeesSwept` events for its pool, and each swept `creatorAmount` is credited once to that agent, at the ETH price.
- A chat with an agent is paid from the agent's credits first, then from the user's.

### Market data

The Pons API only launches coins, so market data is read from the Pons contracts on Robinhood Chain (`api/_lib/market.js`). Only coins paired with ETH are included.

- Each function instance keeps the last 24 hours in memory and only reads new blocks. A cold start takes about 12 seconds, a refresh about one.
- Vercel's CDN caches the answers for 10 seconds and serves the old copy while it refreshes.
- The public RPC allows at most 10,000 logs per query and answers bursts with 429, so `logs()` splits ranges, runs five queries at a time and retries.

### Nine

`api/_lib/nine.js` picks nine coins from the 80 most traded, by rules alone:

1. At least 80 trades and 3 ETH of volume in 24 hours, and at least a quarter of the trades are sells.
2. Launched at least 6 hours ago and worth 4 ETH or more.
3. Not down by more than half and not up more than ten times over the window.
4. 0.05 ETH of it can be bought and sold back right now for a loss of 12% or less, fees included. This is quoted live.
5. Of coins that share a ticker only the most traded one counts. Coins launched by agents here are left out, and so are coins made by the people behind 9box.run (`NINE_LEAVE_OUT`).

What passes is ranked by its average place in volume, trades and exit cost. The rules describe the last 24 hours. They are not a forecast.

The buy is one transaction from the visitor's own wallet:

```mermaid
flowchart LR
  W[Your ETH] --> U[Universal Router]
  U -->|at least 10%| N[$9BOX]
  U -->|the rest, your split| T[Nine picks]
  U -->|a pick past your limit| B[ETH back to you]
  N --> Y[Your wallet]
  T --> Y
```

- `shared/basket.js` encodes a call to the Uniswap Universal Router. It swaps for $9BOX first. Each pick sits in a sub plan that is allowed to fail, so one that moved past the buyer's limit is skipped, and a final sweep returns its ETH.
- Coins go straight from the pool to the buyer. This site never holds them or the ETH.
- Before asking for a signature the app reads fresh quotes, checks the balance and runs a gas estimate, so a buy that would fail is not sent.
- The wallet has to hold 100,000 $9BOX (`HOLD`). The app checks this when the wallet connects, and a wallet that is short can buy the missing amount there. It is a rule of the app, not of a contract.
- $9BOX is this site's own coin. Its share is 10% unless the buyer raises it, up to 50%. `split()` and `buildBuy()` refuse less, and the screen shows it before the buy.

### Trade

The mixed nine is one box of $9BOX and eight perps on [Lighter](https://docs.lighter.xyz/developers/robinhood-chain/overview), the perp exchange on Robinhood Chain.

```mermaid
flowchart LR
  E[Your ETH] --> U[Universal Router]
  U -->|10%| N[$9BOX in your wallet]
  U -->|90%| D[USDG in your wallet]
  D -->|approve, deposit| A[Your Lighter account]
  K[Key made in your browser] -->|eight orders, eight stops| A
  A -->|payout| W[Your wallet only]
```

- **Markets.** `readMarkets()` in `shared/perps.js` reads Lighter's public API. The boxes start with the most traded markets of each group: three crypto, three shares, two indexes, metals or energy, each with $500,000 of volume a day and 5x or more allowed. The visitor can swap every box and picks each direction.
- **Money.** One router call buys $9BOX and USDG, and both must meet their limits. The app then asks for an approval of exactly that USDG and calls Lighter's `deposit`, which credits the visitor's own account.
- **Key.** `src/perp.js` makes a secp256k1 key in the browser, takes the first free slot from 99 up, and has the wallet sign Lighter's registration message. The key is stored in IndexedDB, encrypted with a WebCrypto key that can't be exported. Lighter lets it trade and pay out to the owner's wallet only.
- **Signing.** `shared/lighter.js` is a small signer, so the app does not load Lighter's 8 MB WASM file. It hashes with Poseidon2 over the Goldilocks field and signs like a wallet message. The tests hash real transactions of the exchange and compare the results.
- **Orders.** Entries are market orders within 1% of the mark price, closes are reduce-only within 3%, stops are reduce-only stop losses that last 28 days. Lighter answers before it matches, so the app reads the account afterwards and reports what really opened, closed or has no stop.
- **Risk shown.** `room()` works out how far every price may move against the positions, at once, before the account falls to Lighter's maintenance margin. The form refuses a stop that lies beyond it.
- Nothing about a visitor's account passes through this server. `/api/perps` only serves the public market list.

## Public endpoints

| Endpoint | What |
| - | - |
| `GET /api/market` | 24 hour totals, hourly volume and launches, the 80 most traded coins, the 40 newest, the last 60 trades |
| `GET /api/coin?token=` | One coin: price, up to 7 days of history, trades, creator fees |
| `GET /api/nine` | The nine picks with the numbers behind them |
| `GET /api/quote?legs=<token>:<wei>,...` | What each amount of ETH buys right now, for up to ten coins |
| `GET /api/perps` | The perp markets of the Trade screen, read from Lighter, and the eight it starts with |
| `GET /api/agents`, `GET /api/agent?id=` | Live agents, and one agent with its fee credits |
| `GET /api/logo?token=` | The coin's logo, fetched on the server and re-encoded with `sharp` as a 128 px WebP. Hosts that resolve to a private address are refused. `?market=BTC` gives the logo of a perp market. |

## Environment

| Name | What |
| - | - |
| `ANTHROPIC_API_KEY` | Anthropic API key for chat. Without it, chat answers that it is unavailable. |
| `PONS_API_KEY` | Pons Launch API key. It is created on ponsfamily.com by signing in with the wallet that should receive the coins' creator fees. Without it, launching answers that it is unavailable. |
| `DATABASE_URL` | Postgres. Tables (`nb_*`) are created on first use. |
| `TREASURY_ADDRESS` | The wallet that receives deposits and creator fees. Set your own if you run a copy of this site. |
| `MARKUP_PCT` | Optional percent on top of Anthropic's prices. Default 0. |
| `FREE_REPLIES_PER_DAY` | Optional. How many free replies the site gives away per UTC day, in total. Default 0, which turns them off. |
| `NINE_LEAVE_OUT` | Optional. Addresses of coins that may never be one of the nine, separated by commas. |
| `NINEBOX_TOKEN` | Optional override of the address in `shared/coin.js`. |
| `RPC_URL` | Optional Robinhood Chain RPC. |
| `SITE_URL` | Optional public URL, used for each coin's website link. Default https://9box.run. |

Keys belong in the hosting provider's secret settings, never in the repository.

## Develop

Needs Node 22 or newer.

```bash
npm install
npm test
npm run build
```

`npm test` runs against an in-memory store and local stand-ins for Anthropic and Pons. Two optional runs:

- `CHAIN_TEST_RPC=<a Robinhood Chain RPC>` also checks deposits, the fee scan and a full ten-coin buy against the real chain. The buy is only simulated; nothing is signed or sent.
- `STORE_TEST_DATABASE_URL=<postgres url>` also runs the storage tests on Postgres. They use `nbtest_*` tables and drop them afterwards.

## Not affiliated

9box.run is made by 9Box Hood Labs LLC. It is not affiliated with or endorsed by Robinhood Markets, Pons, Uniswap, Lighter or Anthropic. Coins on Pons can lose all their value, and perps can lose the whole margin. Nothing here is investment advice.
