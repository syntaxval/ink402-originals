<p align="center">
  <a href="https://ink402-originals.pages.dev"><img src="docs/images/banner.webp" alt="Sell the original. Know every copy. The Matterhorn, a folded recipe, and the signatures hidden in Alice's and Bob's copies of the photo." width="100%"></a>
</p>

<h1 align="center">ink402 originals</h1>

<p align="center">
  A shop for photos, films and recipes. Every copy is signed for its buyer, invisibly.<br>
  If one leaks, the file itself says whose it was.
</p>

<p align="center">
  <a href="https://ink402-originals.pages.dev"><b>Try it</b></a> ·
  <a href="#autographs"><b>Autographs</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="docs/architecture.md"><b>Design notes</b></a>
</p>

<p align="center">
  <a href="https://github.com/syntaxval/ink402-originals/actions/workflows/ci.yml"><img src="https://github.com/syntaxval/ink402-originals/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-b45309" alt="License: Apache 2.0"></a>
  <a href="https://ink402-originals.pages.dev"><img src="https://img.shields.io/badge/live-ink402--originals.pages.dev-4c6f62" alt="Live demo"></a>
  <img src="https://img.shields.io/badge/Stellar-testnet-0f172a?logo=stellar&logoColor=white" alt="Stellar testnet">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Rust-Soroban-b9654f?logo=rust&logoColor=white" alt="Rust and Soroban">
  <img src="https://img.shields.io/badge/TypeScript-5268a8?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React_19-5268a8?logo=react&logoColor=white" alt="React 19">
  <img src="https://img.shields.io/badge/Python-4c6f62?logo=python&logoColor=white" alt="Python">
  <img src="https://img.shields.io/badge/Cloudflare-b5803c?logo=cloudflare&logoColor=white" alt="Cloudflare">
</p>

> [!WARNING]
> This is an experiment with test money. Nobody outside the project has reviewed the contracts. Don't put the full app on the internet: some of its routes don't check who is asking, and its secrets have public default values. The demo runs a stricter version of the same server.

## What it does

- **Every copy is an original.** Two buyers of the same photo get two different files. They look the same, and each one carries its buyer's ID in the pixels.
- **A leak names its buyer.** Crop the photo, save it as a small JPEG, remove the metadata. The ID is still there.
- **Creators get paid in the same step.** A contract splits each payment between the creator and the shop. The shop takes 2%, and the contract never allows more than 5%.
- **No email, no password, no coins to buy first.** Touch ID controls an account on Stellar, and the server pays the network fee.
- **Agents can shop too.** You approve a budget with a Ledger, and an AI agent buys within it. The contract enforces the limit.
- **Prices can move.** Fixed, falling with time, pay what you want, or an auction for a single copy.

## Try it

The demo is at [ink402-originals.pages.dev](https://ink402-originals.pages.dev). It runs on Stellar's test network. A tap on Touch ID creates an account there, with 500 test dollars in it. Every purchase, bid and refund is a transaction that you can look up, and it takes about five seconds because it waits for the next ledger. The money is test money.

- **Touch ID** is the key to your account. There is no password.
- **12 words** bring the account back if you lose the device. You can also add a second device with a QR code.
- **A Ledger** works in Chrome and Edge. It can pay, and it can give an AI agent a budget.
- **Two APIs** sell data to agents, one request at a time. One of them reads the current fees on Stellar's test network, and those numbers are real.
- **The film gets cheaper** every minute, from $1.00 down to $0.10. After ten minutes it starts over. A price you were quoted is good for two minutes.
- **The field note costs what you want**, from $0.05.
- **An auction** starts every ten minutes. If somebody outbids you, the contract sends your money back in the same transaction.

[What is this?](https://ink402-originals.pages.dev/#about) tells the whole story with pictures, and its [advanced part](https://ink402-originals.pages.dev/#about/advanced) lets you damage a signed photo and see if the ID survives.

It has a day and a night theme. The page follows your system until you pick one in the header.

<p align="center">
  <img src="docs/images/shop.webp" alt="The shop with an auction, a film whose price drops, a field note for what you want to pay, a recipe, a photo and data for agents." width="100%">
  <br><sub>The recipe and the field note are sheets of paper, folded like letters. They open when you do.</sub>
</p>

Then play detective. Alice, Bob and Carol are made up, but their copies are signed like all others. One of them puts theirs online. You guess who. The file knows.

<p align="center">
  <img src="docs/images/leak.webp" alt="A cropped and compressed recipe is traced back to Bob." width="100%">
</p>

You can also buy a copy, crop it, save it as a JPEG and drop it into Studio, under Verify Leak. It should name your account and link to the payment. Or sell a photo of your own. The payment is real, but only you see the offer, and the photo stays in your browser.

## The bigger idea

Think of an eBay that nobody owns: a self-governed marketplace, where contracts enforce the rules instead of a company. The shop here sells photos and recipes, but the contracts don't care what is sold.

- **Business to customer.** A photographer, a label or a bakery sells to its fans directly and gets paid in seconds.
- **Business to business.** A supplier sells designs, reports or data to other companies. Each client gets a signed copy, and software can buy by the request.
- **Any other trade.** Tickets, licences, spare parts, handmade chairs. Physical goods would also need a contract that holds the money until they arrive, and that isn't built.

It doesn't govern itself yet. I run the server, I can change the fee within the 5% limit, and I can cancel an auction, which refunds the bid. In a self-governed version, the buyers and sellers would vote on those things.

## Autographs

An autograph is a random 64-bit number that belongs to one purchase. This is what it looks like in a photo, made visible:

<p align="center">
  <img src="docs/images/signature.webp" alt="The summit of the Matterhorn, next to the hidden patterns in Alice's and Bob's copies. The patterns differ." width="100%">
</p>

|                        | How it is signed                                                                                                                                                                                                                                                   |
| :--------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Photos and recipes** | In each block of 8 by 8 pixels, two frequencies are nudged so that one is stronger. Which one wins is a 0 or a 1. The ID and its checksum take 80 blocks and repeat across the picture. The reader lets all the repeats vote, so a piece of the picture is enough. |
| **Films**              | The film is encoded twice with opposite marks and cut into 64 slices. Each buyer gets slice 1 from version A or B, slice 2 from version A or B, and so on. The order is the ID.                                                                                    |
| **Audio**              | The ID sits in the middle frequencies of the sound. Only the full app does this.                                                                                                                                                                                   |

There is a promo, and of course it's signed too. Your browser puts your copy together by joining bytes, so nothing has to be encoded again:

<p align="center">
  <img src="docs/images/film.webp" alt="The ink402 film: a recipe is sold twice, one copy leaks, and the hidden signature names the buyer." width="600">
</p>

### What an autograph survives

I measured this with the files in the demo. Other files can do better or worse.

| What happened to the copy | Picture                          | Film                                 |
| :------------------------ | :------------------------------- | :----------------------------------- |
| Renamed, metadata removed | Found                            | Found                                |
| Compressed again          | Found, JPEG quality 75 to 30     | Found at x264 CRF 28, lost at CRF 33 |
| Cropped                   | Found, also with JPEG quality 60 | Not tested, probably lost            |
| Made smaller              | Found at 75%, **lost** at 50%    | Found at 540p, **lost** at 480p      |
| Cropped and made smaller  | **Lost**                         | **Lost**                             |
| Never signed              | Names nobody                     | Names nobody                         |

### What it can't do

- **It doesn't stop copying.** It only tells you whose copy it was.
- **It isn't proof.** A file can be stolen from an honest buyer. Take a match as a strong hint.
- **It can be removed.** Somebody who knows how the mark works can wash it out, and two buyers who compare their copies can see where they differ.
- **The demo gives its originals away.** Its server is too small to sign films, so your browser signs your copy, and it needs the unsigned file for that. In the full app the originals stay on the server.

## How it works

One sale in the full app:

```mermaid
sequenceDiagram
    participant B as Buyer
    participant S as Server
    participant C as Contract on Stellar
    participant A as Autograph service
    B->>S: GET /api/items/frost
    S-->>B: 402 Payment Required, with the price
    Note over B: Approve with Touch ID
    B->>S: The same request, with a signature
    S->>C: Pay, with the network fee covered
    C->>C: Split between creator and shop
    S->>A: Sign a copy with a new ID
    A-->>S: This buyer's file
    S-->>B: 200 OK, the file and a receipt
```

A leaked file goes the other way. The service reads the ID, and the server finds the purchase and its payment on Stellar.

The picture reader exists twice, in [Python](services/autograph/watermark.py) for the full app and in [TypeScript](apps/web/src/showcase/watermark.ts) for the demo. Each can read what the other wrote.

## Run the full app

You need Node 24, pnpm, [uv](https://docs.astral.sh/uv/) and ffmpeg.

```bash
pnpm install
pnpm dev:autograph   # in one terminal
pnpm dev:sim         # in another, with simulated payments
```

Open http://localhost:5173. `pnpm dev` uses Stellar's test network instead. Without a `DATABASE_URL`, the server forgets everything when it stops. `docker compose up -d` starts a PostgreSQL for it.

`pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm build` do what they say. `cargo test` in `contracts` tests the contracts, and `uv run pytest` in `services/autograph` tests the signatures.

### Run the demo

The demo is one Cloudflare Worker with a Durable Object, and a website in front of it. You also need the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) and Rust, once, to build the contracts.

```bash
(cd contracts && stellar contract build)
pnpm --filter @ink402/api set-up:demo local   # makes accounts and contracts on testnet
pnpm --filter @ink402/api dev:demo            # in one terminal
pnpm --filter @ink402/web dev:showcase        # in another
```

The keys are saved in `~/.ink402-originals`, outside the project. `pnpm --filter @ink402/api check:demo` plays a few visitors against the running server. They create accounts, pay, bid, lose a device and try to cheat, all on testnet, in about a minute.

### Put the demo online

It fits in Cloudflare's free plan. Deploy the server first, because the website connects to it:

```bash
pnpm --filter @ink402/api set-up:demo production
pnpm --filter @ink402/api ship:demo
pnpm --filter @ink402/web build:showcase
cd apps/web && pnpm --filter @ink402/api exec wrangler --cwd "$PWD" pages deploy
```

Stellar resets the test network about four times a year. Delete `~/.ink402-originals/production.*` then, and run all four again. Passkeys belong to one domain, so accounts don't move with you to another one.

### Sell something else

The items are in [shop.ts](apps/api/src/cloudflare/shop.ts). This puts your own photo in the shop and removes its metadata, including the place where you took it:

```bash
cd apps/web
../../services/autograph/.venv/bin/python content/photo.py path/to/photo.jpg my-photo
```

It writes `my-photo.jpg` and a blurred `my-photo-preview.webp`. Add an item for them in `shop.ts`. With `paidLike` it shares the payout account of another item, and without it you run `set-up:demo` again.

The recipe, the field note, the film and the pictures on this page are drawn in code. [apps/web/content](apps/web/content) has the scripts.

## What is in here

| Folder                                                   |                                                              |
| :------------------------------------------------------- | :----------------------------------------------------------- |
| [`services/autograph`](services/autograph)               | Signs and reads pictures, audio and video. Python            |
| [`contracts/splitter`](contracts/splitter)               | Splits a payment between creator and shop. Rust, Soroban     |
| [`contracts/passkey-account`](contracts/passkey-account) | An account that accepts passkeys and a printed recovery card |
| [`contracts/budget-vault`](contracts/budget-vault)       | A budget for an agent, with a total and a limit per payment  |
| [`contracts/auction`](contracts/auction)                 | Auctions that return the money of whoever was outbid         |
| [`apps/web`](apps/web)                                   | The shop and the demo. React, Vite, Tailwind                 |
| [`apps/api`](apps/api)                                   | The server. Hono, with PostgreSQL or as a Cloudflare Worker  |
| [`apps/mcp`](apps/mcp)                                   | Lets an AI agent search, buy and check its budget            |
| [`packages/signers`](packages/signers)                   | Passkeys, Ledger and session keys                            |
| [`packages/shared`](packages/shared)                     | Types and prices                                             |

## The other one

This was called ink402 at first. [ink402 secrets](https://github.com/syntaxval/ink402-secrets) started as a copy of it and became the opposite: it sells secrets that its own server can't read. The paper and ink of the banana cake recipe come from there.

## License

[Apache 2.0](LICENSE), except the photos of the Matterhorn and of the frost, which are © syntaxval, and the fonts, which have [their own license](apps/web/content/fonts/LICENSE.txt).

Made by [syntaxval](https://github.com/syntaxval).
