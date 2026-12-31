import { type ReactNode, type Ref, useState } from "react";
import type { SplitterStatus } from "../../lib/x402-client.js";
import { Architecture, Auction, KeyTree, Sale } from "./diagrams.js";
import { Blocks, BreakIt, Slices } from "./marks.js";

/** How everything works, for people who build such things. */
export function Advanced({
  ref,
  splitter,
}: {
  ref: Ref<HTMLElement>;
  splitter: SplitterStatus["splitter"];
}) {
  return (
    <section ref={ref} className="advanced">
      <header>
        <h2>Advanced</h2>
        <p>
          The same story again, this time with the machinery. It has two halves. One hides a number
          in a file and finds it again. The other moves money on Stellar, a public ledger, with four
          contracts I wrote in Rust. This copy uses Stellar's test network.
        </p>
      </header>

      <Part title="Three places, and what each one does">
        <p>
          Your browser has the key to your account. My server sells things and remembers who has
          which number. Stellar has the money and enforces the rules about it.
        </p>
        <Architecture />
        <p>
          The server is one Cloudflare Durable Object with its own SQLite database, which fits in
          the free plan. It's too small to process films. So in this demo your browser signs your
          copy, and it needs the unsigned file for that. The full app signs on the server and never
          lets an original out.
        </p>
      </Part>

      <Part title="One sale, from start to finish">
        <p>
          The web has had an error for this since the nineties. Code 402 means "Payment Required",
          and hardly anybody ever used it. Here the server really answers with it, and says what it
          costs. The browser signs a payment and asks again. This is called x402, and that's where
          the name ink402 comes from.
        </p>
        <Sale />
        <p>
          The ID is 64 random bits. It isn't made from your name or your account, so a stranger who
          reads it from a file learns nothing. Only my server knows which purchase it belongs to.
        </p>
      </Part>

      <Part title="How to hide a number in a photo">
        <p>
          Cut the photo into blocks of 8 by 8 pixels, the same blocks that JPEG uses. In each block,
          compare two patterns of waves that are almost equally strong in most pictures. If the
          first one is stronger, the block says 1. If it's the second, it says 0. Where a block says
          the wrong thing, nudge the pixels until it doesn't.
        </p>
        <Blocks />
        <p>
          The ID takes 64 blocks, and 16 more hold a checksum. That's a tile of 80 by 64 pixels, and
          it repeats across the picture. There are 540 of them in the photo of the frost. To read
          it, all the repeats vote on every bit. After a crop nobody knows where the blocks start,
          so the reader tries all 64 positions of the grid and all 80 places in the tile until the
          checksum fits.
        </p>
        <BreakIt />
        <p>
          Shrinking is the hard one, because it changes the size of the blocks. The reader can only
          undo it if it knows the size the photo was sold in, and a crop hides that.
        </p>
      </Part>

      <Part title="How to sign a film without making it again">
        <p>
          Encoding a film for every buyer would take a computer minutes. So I encode it only twice,
          before anybody buys it. All of version A says 0 and all of version B says 1. Both are cut
          into 64 slices of the same length, and every buyer gets their own mix.
        </p>
        <Slices />
        <p>
          Your browser puts the mix together by joining bytes, which takes no time. To read a leaked
          film it looks at two frames in every slice, and notes A or B. If at least 52 of the 64
          agree with a buyer, that's the one. By chance, that happens once in several million tries.
        </p>
      </Part>

      <Part title="What an autograph survives">
        <p>I measured this with the files in this shop. Other files can do better or worse.</p>
        <Survival />
      </Part>

      <Part title="An account without a password or an email address">
        <p>
          Every account is a small contract of its own on Stellar. It has a list of up to 16 keys,
          and any of them can approve a payment. A passkey is one kind. Your device makes it and no
          website ever gets to see it, not even this one. The contract checks its signature itself.
        </p>
        <KeyTree />
        <p>
          The 12 words are made in your browser, and I never see them. If a device is stolen, you
          remove its key with another one. The contract refuses to remove the last key, so nobody
          can lock themselves out by accident.
        </p>
      </Part>

      <Part title="Pocket money for a robot">
        <p>
          Programs can shop here too, because a 402 answer is easy to read for a machine. But I
          wouldn't give one my wallet. So you put a budget in a contract, with your Ledger. The
          robot has a key that can spend from it, up to a limit per payment, until the money or the
          time runs out. It doesn't matter how convincing the web page was that told it to buy a
          boat.
        </p>
        <Robot />
      </Part>

      <Part title="An auction that never owes anybody">
        <p>
          A bid is real money, and it waits in the contract. When a higher one arrives, the old one
          goes back in the same transaction. Either both happen or neither does. So at any moment
          the contract holds one bid per auction at most.
        </p>
        <Auction />
        <p>
          When the time is up, anybody can call <code>settle()</code>. If the bidders forget, my
          server does it after two minutes, as long as somebody is looking at the shop.
        </p>
      </Part>

      <Part title="Nobody needs a coin to pay the network">
        <p>
          Stellar charges its fees in its own coin, XLM. You shouldn't have to know that. You sign
          the payment, and my server wraps it in a transaction of its own and pays the fee. When you
          buy something, your dollars never touch my account on the way. Stellar takes one
          transaction at a time from each account, so eight of mine take turns, and several people
          can pay at once.
        </p>
      </Part>

      <Part title="What if I'm the one who cheats?">
        <p>You're trusting a stranger's website, so here is what I could do and what I couldn't.</p>
        <dl className="cheats">
          <Cheat title="I take a bigger cut" verdict="No">
            I can change the 2%, but the contract refuses more than 5%, whoever asks. That number is
            in its code. Tips always go to the author in full.
          </Cheat>
          <Cheat title="I charge you twice" verdict="No">
            A signature is good for one payment, of one amount, to one author. It's worthless after
            that, and also if it isn't used within about three minutes.
          </Cheat>
          <Cheat title="I keep your bid" verdict="No">
            I can cancel an auction. Then the contract sends the whole bid back to you. It has no
            function that sends it to me.
          </Cheat>
          <Cheat title="I show one price and have you sign another" verdict="Yes">
            With Touch ID, your browser signs what my server prepared, and doesn't check it first. A
            Ledger shows you the amount on its own screen.
          </Cheat>
          <Cheat title="I spend your robot's budget" verdict="Yes">
            The money passes through my account on its way into the contract, and my server makes
            the robot's key. I'd change both before this touches real money.
          </Cheat>
          <Cheat title="I blame the wrong person" verdict="Yes">
            Only my database knows which ID belongs to whom. The payment is public, but the ID isn't
            in it. For now you'd have to take my word.
          </Cheat>
        </dl>
      </Part>

      <Part title="What it can't do yet">
        <ul className="limits">
          <li>Nobody outside the project has reviewed the contracts.</li>
          <li>
            It doesn't govern itself. One account of mine can change the fee and cancel auctions.
            For a marketplace without an owner, a vote would have to do that.
          </li>
          <li>Two buyers who compare their copies can see where they differ, and blur it.</li>
          <li>A photo of the screen, or a retyped recipe, has no ID in it.</li>
          <li>
            Payments are public. Stellar shows which account paid whom and how much. It doesn't show
            what was bought, only a scrambled code.
          </li>
          <li>Sound can be signed too, but only in the full app.</li>
        </ul>
        {splitter && (
          <p>
            Don't take my word for any of this.{" "}
            <a href={splitter.explorerUrl} target="_blank" rel="noreferrer">
              Look at the live contract
            </a>
            . It has split many payments so far, and yours will be in there too.
          </p>
        )}
      </Part>
    </section>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

const TESTS: [string, string, string][] = [
  ["Renamed, metadata removed", "Found", "Found"],
  ["Compressed again", "Found, down to JPEG 30%", "Found at CRF 28, lost at 33"],
  ["Cropped", "Found", "Not tested, probably lost"],
  ["Made smaller", "Found at 75%, lost at 50%", "Found at 540p, lost at 480p"],
  ["Cropped and made smaller", "Lost", "Lost"],
  ["Never signed", "Names nobody", "Names nobody"],
];

function Survival() {
  return (
    <table>
      <thead>
        <tr>
          <td />
          <th scope="col">Picture</th>
          <th scope="col">Film</th>
        </tr>
      </thead>
      <tbody>
        {TESTS.map(([what, picture, film]) => (
          <tr key={what}>
            <th scope="row">{what}</th>
            <td data-lost={picture === "Lost" || undefined}>{picture}</td>
            <td data-lost={film === "Lost" || undefined}>{film}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const BUDGET = 100;
const PER_PAYMENT = 60;
const WISHES = [
  { name: "Some data", cents: 5 },
  { name: "A poster", cents: 25 },
  { name: "A photo", cents: 50 },
  { name: "A boat", cents: 9900 },
];
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The rules of the budget contract, without the contract. */
function Robot() {
  const [spent, setSpent] = useState(0);
  const [answer, setAnswer] = useState("The robot is waiting for your orders.");
  const buy = ({ name, cents }: (typeof WISHES)[number]) => {
    if (cents > PER_PAYMENT) {
      setAnswer(`Refused. ${dollars(cents)} is more than ${dollars(PER_PAYMENT)} per payment.`);
    } else if (spent + cents > BUDGET) {
      setAnswer(`Refused. Only ${dollars(BUDGET - spent)} of the budget is left.`);
    } else {
      setSpent(spent + cents);
      setAnswer(`Bought: ${name.toLowerCase()}, for ${dollars(cents)}.`);
    }
  };
  return (
    <div className="try">
      <h4>Be the robot</h4>
      <p>
        Your budget is {dollars(BUDGET)}, with {dollars(PER_PAYMENT)} per payment at most. This one
        only plays the contract's rules. No money moves.
      </p>
      <div className="robot-buttons">
        {WISHES.map((wish) => (
          <button key={wish.name} type="button" onClick={() => buy(wish)}>
            {wish.name} <b>{dollars(wish.cents)}</b>
          </button>
        ))}
      </div>
      <div className="robot-budget" aria-hidden="true">
        <i style={{ width: `${(spent / BUDGET) * 100}%` }} />
      </div>
      <p className="robot-answer">
        <span aria-live="polite">{answer}</span>
        <span>
          {dollars(BUDGET - spent)} left{" "}
          {spent > 0 && (
            <button
              type="button"
              onClick={() => {
                setSpent(0);
                setAnswer("A fresh budget. Spend it wisely.");
              }}
            >
              Fill it up
            </button>
          )}
        </span>
      </p>
    </div>
  );
}

function Cheat({
  title,
  verdict,
  children,
}: {
  title: string;
  verdict: "Yes" | "No";
  children: ReactNode;
}) {
  return (
    <div>
      <dt>
        {title}
        <span data-can={verdict === "Yes" || undefined}>
          {verdict === "Yes" ? "I could" : "I couldn't"}
        </span>
      </dt>
      <dd>{children}</dd>
    </div>
  );
}
