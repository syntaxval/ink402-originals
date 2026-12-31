import { type ReactNode, useEffect, useRef } from "react";
import type { AboutPart } from "../../lib/use-about.js";
import type { SplitterStatus } from "../../lib/x402-client.js";
import { SOURCE_URL } from "../../showcase/mode.js";
import "./about.css";
import { Advanced } from "./Advanced.js";
import { agreeing, Bits, colorOf, idOf, XRay } from "./marks.js";

const ALICE = idOf("banana-cake", "Alice");
const BOB = idOf("banana-cake", "Bob");

/** What this project is. `#about/advanced` starts at the technical half. */
export function AboutPage({
  part,
  splitter,
  onOpenShop,
  onPlayDetective,
}: {
  part: AboutPart;
  splitter: SplitterStatus["splitter"];
  onOpenShop: () => void;
  onPlayDetective: () => void;
}) {
  const advanced = useRef<HTMLElement>(null);
  const goToAdvanced = () => {
    const isCalm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    advanced.current?.scrollIntoView({ behavior: isCalm ? "auto" : "smooth" });
  };
  const skip = () => {
    // The address can be shared. If it's there already, nothing else would move the page.
    if (part === "advanced") goToAdvanced();
    else window.location.hash = "#about/advanced";
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the address should move the page.
  useEffect(() => {
    if (part === "advanced") goToAdvanced();
    else window.scrollTo(0, 0);
  }, [part]);
  useEffect(() => {
    const before = document.title;
    document.title = "What is this? | ink402 originals";
    return () => {
      document.title = before;
    };
  }, []);

  return (
    <main className="about">
      <header className="about-top">
        <div>
          <h1>What is this?</h1>
          <p>
            A shop where no two copies are the same. Every photo, film and recipe is secretly signed
            for the person who buys it. If a copy turns up where it shouldn't, the file itself says
            whose it was.
          </p>
          <p>
            It's an experiment, and all the money here is play money. Every new account gets $500 of
            it, so go wild.
          </p>
          <div className="about-buttons">
            <button type="button" className="main" onClick={onOpenShop}>
              Look around the shop
            </button>
            <button type="button" onClick={skip}>
              Skip to the advanced part
            </button>
          </div>
        </div>
        <XRay />
      </header>

      <section className="about-story">
        <h2>A story about a cake</h2>
        <Chapter
          title="Marta has a recipe"
          picture={
            <div className="scene is-shop">
              <img src="/showcase/recipe-preview.webp" alt="A recipe, folded like a letter" />
              <b>$0.10</b>
            </div>
          }
        >
          <p>
            It's for a banana cake, and it took her years. She'd like to sell it for ten cents. But
            she knows how this goes. One person buys it, posts it in a group chat, and nobody ever
            pays for it again.
          </p>
        </Chapter>
        <Chapter
          title="Alice and Bob each buy it"
          picture={
            <div className="scene is-split">
              <p>
                <b>10 cents</b> from Alice
              </p>
              <div aria-hidden="true">
                <i />
                <i />
              </div>
              <p>
                <b>9.8 cents</b> to Marta
              </p>
              <p>
                <b>0.2</b> to the shop
              </p>
            </div>
          }
        >
          <p>
            They put a finger on Touch ID, and that's it. No email, no password, no card number.
            About five seconds later Marta has her money. It never waits in an account of mine,
            because it goes straight from the buyer to her.
          </p>
        </Chapter>
        <Chapter
          title="They get two different files"
          picture={
            <div className="scene is-twins">
              {(
                [
                  ["Alice", ALICE],
                  ["Bob", BOB],
                ] as const
              ).map(([name, id]) => (
                <figure key={name}>
                  <img src="/showcase/recipe-sheet.webp" alt={`${name}'s copy of the recipe`} />
                  <figcaption>
                    {name}'s copy
                    <Bits id={id} color={colorOf(name)} />
                  </figcaption>
                </figure>
              ))}
            </div>
          }
        >
          <p>
            You can hold them next to each other and see nothing. But each file has a number hidden
            in its pixels, and that number belongs to one buyer. The squares show it. Think of it as
            an autograph that only a computer can read.
          </p>
        </Chapter>
        <Chapter
          title="Then the recipe is all over the internet"
          picture={
            <div className="scene is-chat">
              <p>you HAVE to try this one</p>
              <img src="/showcase/recipe-sheet.webp" alt="The recipe, cropped" />
              <small>IMG_4021.jpg, cropped and compressed</small>
            </div>
          }
        >
          <p>
            Somebody cut off the edges, saved it as a small JPEG and gave it a boring name. Marta
            asks around. Alice says it wasn't her. Bob says it wasn't him.
          </p>
        </Chapter>
        <Chapter
          title="Marta asks the file"
          picture={
            <div className="scene is-match">
              <Suspect name="The leak" id={BOB} color="var(--ink)" />
              <Suspect name="Alice" id={ALICE} color={colorOf("Alice")} against={BOB} />
              <Suspect name="Bob" id={BOB} color={colorOf("Bob")} against={BOB} />
            </div>
          }
        >
          <p>
            The number is still in there. It repeats all over the picture, so a piece is enough.
            Alice's number is different, and Bob's fits all the way. Oh, Bob.
          </p>
          <button type="button" className="main" onClick={onPlayDetective}>
            Play detective yourself
          </button>
        </Chapter>
      </section>

      <section className="about-questions">
        <h2>What I'm trying to find out</h2>
        <ul>
          <li>Can a file remember who bought it, without anybody seeing it?</li>
          <li>Would people share less if their copy had their name in it?</li>
          <li>Can a payment of ten cents make sense, if nearly all of it goes to the author?</li>
          <li>Can a shop be this simple, with no sign-up at all?</li>
        </ul>
      </section>

      <section className="about-part">
        <h2>The bigger idea: an eBay that nobody owns</h2>
        <div className="about-idea">
          <p>
            A marketplace usually belongs to a company. It holds the money, sets the fees and can
            change the rules overnight. I'd like to see one that governs itself. The rules are in
            contracts that everybody can read, and the people who trade there decide about them.
          </p>
          <table>
            <thead>
              <tr>
                <td />
                <th scope="col">Usually</th>
                <th scope="col">Here</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Who holds the money?</th>
                <td>The company</td>
                <td>Nobody. It goes straight to the seller, and bids wait in a contract.</td>
              </tr>
              <tr>
                <th scope="row">How high can the fee go?</th>
                <td>As high as the company likes</td>
                <td>5%. The contract refuses more.</td>
              </tr>
              <tr>
                <th scope="row">Who makes the rules?</th>
                <td>The company</td>
                <td>Still me. One day, the buyers and sellers.</td>
              </tr>
            </tbody>
          </table>
          <p>This shop sells photos and recipes, but the contracts don't care what is sold.</p>
          <dl className="about-more">
            <div>
              <dt>Business to customer (B2C)</dt>
              <dd>
                A photographer, a record label or a bakery sells to its fans directly, and has the
                money in seconds.
              </dd>
            </div>
            <div>
              <dt>Business to business (B2B)</dt>
              <dd>
                A supplier sells designs, reports or data. Every client gets a signed copy, and
                their software can do the shopping.
              </dd>
            </div>
            <div>
              <dt>Any other trade</dt>
              <dd>
                Tickets, licences, spare parts, handmade chairs. If it has a price, it can be sold
                this way.
              </dd>
            </div>
            <div>
              <dt>What's missing for that</dt>
              <dd>
                A way to vote on the rules. And for things that come by post, a contract that holds
                the money until they arrive.
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="about-part">
        <h2>What else you can do</h2>
        <dl className="about-more">
          <div>
            <dt>Sell a photo of your own</dt>
            <dd>
              Pick a price that is fixed, falls over time, or is up to the buyer. In this demo only
              you see the offer, and the photo stays in your browser.
            </dd>
          </div>
          <div>
            <dt>Bid for the only copy</dt>
            <dd>
              A new auction starts every ten minutes. If somebody outbids you, your money is back
              before you can get angry.
            </dd>
          </div>
          <div>
            <dt>Give a robot some pocket money</dt>
            <dd>
              With a Ledger you can let an AI agent shop for you. It gets a budget and can't talk
              its way past it.
            </dd>
          </div>
          <div>
            <dt>Lose your phone</dt>
            <dd>
              Print 12 words or add a second device first. Both bring your account back, with
              everything you bought.
            </dd>
          </div>
        </dl>
      </section>

      <section className="about-part">
        <h2>The small print, but honest</h2>
        <ul className="about-print">
          <li>This doesn't stop anybody from copying. It only tells you whose copy it was.</li>
          <li>
            It's a strong hint and not proof. Somebody may have stolen the file from an honest
            buyer. Sorry, Bob.
          </li>
          <li>Somebody who knows how the mark works can wash it out.</li>
          <li>
            Stellar resets its test network a few times a year. Then the accounts here are gone too,
            so don't get attached to your $500.
          </li>
        </ul>
      </section>

      <section className="about-part">
        <h2>Who made it</h2>
        <p>
          I'm syntaxval. This is one of several projects I build to try out ideas and show what I
          can do. The{" "}
          <a href={SOURCE_URL} target="_blank" rel="noreferrer">
            code is on GitHub
          </a>
          , and so are{" "}
          <a href="https://github.com/syntaxval" target="_blank" rel="noreferrer">
            the others
          </a>
          . I took the photos myself. Marta, Alice and Bob are made up, but the cake should work.
        </p>
      </section>

      <Advanced ref={advanced} splitter={splitter} />
    </main>
  );
}

function Chapter({
  title,
  picture,
  children,
}: {
  title: string;
  picture: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="chapter">
      <div>
        <h3>{title}</h3>
        {children}
      </div>
      {picture}
    </article>
  );
}

function Suspect({
  name,
  id,
  color,
  against,
}: {
  name: string;
  id: string;
  color: string;
  against?: string;
}) {
  const fits = against && agreeing(id, against);
  return (
    <div data-fits={fits === 64 || undefined}>
      <p>
        <b>{name}</b>
        {fits && <span>{fits === 64 ? "All 64 fit" : `${64 - fits} of 64 are wrong`}</span>}
      </p>
      <Bits id={id} color={color} against={against} />
    </div>
  );
}
