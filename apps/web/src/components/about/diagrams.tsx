import type { ReactNode } from "react";

/** What moves along an arrow. The colours mean the same in every diagram. */
type Kind = "signed" | "money" | "plain";
type Point = [number, number];

interface Drawing {
  size: [number, number];
  content: ReactNode;
}

/** Every drawing exists twice, once for wide windows and once for phones. CSS shows one of them. */
function Figure({ label, wide, tall }: { label: string; wide: Drawing; tall: Drawing }) {
  return (
    <figure className="diagram">
      {[wide, tall].map(({ size: [width, height], content }, index) => (
        <svg
          // biome-ignore lint/suspicious/noArrayIndexKey: there are always these two.
          key={index}
          className={index === 0 ? "wide" : "tall"}
          viewBox={`-2 -2 ${width + 4} ${height + 4}`}
          role="img"
          aria-label={label}
        >
          {content}
        </svg>
      ))}
      <figcaption>
        <span data-kind="signed">Signatures and IDs</span>
        <span data-kind="money">Money</span>
        <span data-kind="plain">Everything else</span>
      </figcaption>
    </figure>
  );
}

const BEND = 16;

function towards([x, y]: Point, [toX, toY]: Point): Point {
  const part = BEND / Math.hypot(toX - x, toY - y);
  return [x + (toX - x) * part, y + (toY - y) * part];
}

function rounded(points: Point[]) {
  return points
    .map((point, index) => {
      const before = points[index - 1];
      const after = points[index + 1];
      if (!before) return `M${point}`;
      if (!after) return `L${point}`;
      return `L${towards(point, before)}Q${point} ${towards(point, after)}`;
    })
    .join("");
}

/** A line with an arrowhead at its end. `points` are corners, with rounded bends between them. */
function Arrow({ points, kind }: { points: Point[]; kind: Kind }) {
  const [endX, endY] = points.at(-1) as Point;
  const [beforeX, beforeY] = points.at(-2) as Point;
  const angle = (Math.atan2(endY - beforeY, endX - beforeX) * 180) / Math.PI;
  return (
    <g className="arrow" data-kind={kind}>
      <path d={rounded(points)} />
      <path d="M-9 -5L0 0L-9 5" transform={`translate(${endX} ${endY}) rotate(${angle})`} />
    </g>
  );
}

/**
 * Text that lines can pass behind. The outline is a copy of its own underneath, because Safari
 * paints one letter after the other, so the outline of each would cover the letter before it.
 */
function Outlined({ children }: { children: ReactNode }) {
  return (
    <>
      <g className="halo">{children}</g>
      {children}
    </>
  );
}

function Lines({ x, y, lines }: { x: number; y: number; lines: string[] }) {
  return (
    <Outlined>
      <text x={x} y={y} textAnchor="middle">
        {lines.map((line, index) => (
          <tspan key={line} x={x} dy={index === 0 ? 0 : 17}>
            {line}
          </tspan>
        ))}
      </text>
    </Outlined>
  );
}

const PLACES = [
  {
    name: "Your browser",
    made: "React, WebAuthn, canvas",
    does: ["Asks for your fingerprint", "Hides the ID in your copy", "Reads IDs from leaks"],
  },
  {
    name: "My server",
    made: "Cloudflare, Hono, SQLite",
    does: ["Names the price", "Pays the network fee", "Knows who has which ID"],
  },
  {
    name: "Stellar",
    made: "Four contracts in Rust",
    does: ["Holds your account", "Splits every payment", "Enforces budgets and bids"],
  },
] as const;

const BOX = { width: 256, height: 180 };

function Place({ x, y, index }: { x: number; y: number; index: 0 | 1 | 2 }) {
  const { name, made, does } = PLACES[index];
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect className="box" width={BOX.width} height={BOX.height} rx="18" />
      <text x="22" y="38" className="name">
        {name}
      </text>
      <text x="22" y="61" className="made">
        {made}
      </text>
      {does.map((line, row) => (
        <text key={line} x="22" y={100 + row * 25} className="does">
          {line}
        </text>
      ))}
    </g>
  );
}

export function Architecture() {
  return (
    <Figure
      label="Your browser sends signed requests to my server. The server sends transactions to Stellar and pays the network fee. It answers the browser with your new ID and a receipt. You can look up every payment on Stellar yourself."
      wide={{
        size: [1080, 316],
        content: (
          <>
            <Place x={0} y={0} index={0} />
            <Place x={412} y={0} index={1} />
            <Place x={824} y={0} index={2} />
            <Arrow
              kind="signed"
              points={[
                [264, 62],
                [404, 62],
              ]}
            />
            <Lines x={334} y={30} lines={["Requests, signed", "with Touch ID"]} />
            <Arrow
              kind="signed"
              points={[
                [404, 124],
                [264, 124],
              ]}
            />
            <Lines x={334} y={149} lines={["Your new ID", "and a receipt"]} />
            <Arrow
              kind="money"
              points={[
                [676, 92],
                [816, 92],
              ]}
            />
            <Lines x={746} y={60} lines={["Transactions", "and their fees"]} />
            <Arrow
              kind="plain"
              points={[
                [128, 188],
                [128, 276],
                [952, 276],
                [952, 188],
              ]}
            />
            <Lines
              x={540}
              y={300}
              lines={["Every payment has a link, so you can look it up without me"]}
            />
          </>
        ),
      }}
      tall={{
        size: [340, 736],
        content: (
          <>
            <Place x={0} y={0} index={0} />
            <Place x={0} y={278} index={1} />
            <Place x={0} y={556} index={2} />
            <Arrow
              kind="signed"
              points={[
                [60, 188],
                [60, 270],
              ]}
            />
            <Lines x={104} y={224} lines={["Signed", "requests"]} />
            <Arrow
              kind="signed"
              points={[
                [176, 270],
                [176, 188],
              ]}
            />
            <Lines x={226} y={224} lines={["Your ID", "and receipt"]} />
            <Arrow
              kind="money"
              points={[
                [60, 466],
                [60, 548],
              ]}
            />
            <Lines x={126} y={502} lines={["Transactions", "and their fees"]} />
            <Arrow
              kind="plain"
              points={[
                [264, 90],
                [312, 90],
                [312, 646],
                [264, 646],
              ]}
            />
            <g transform="translate(332 368) rotate(-90)">
              <Lines x={0} y={0} lines={["You can look up every payment yourself"]} />
            </g>
          </>
        ),
      }}
    />
  );
}

/** From, to, text and kind. The numbers are places in the list of lanes. The same twice is a note. */
type Step = [number, number, string, Kind];
type Phase = { name: string; steps: Step[] };

const LANE_TOP = 44;
const STEP = 44;

function drawSequence(
  lanes: string[],
  phases: Phase[],
  { width, at, letter }: { width: number; at: number[]; letter: number },
): Drawing {
  let y = LANE_TOP;
  const parts = phases.map(({ name, steps }) => {
    y += 34;
    const top = y;
    const rows = steps.map(([from, to, text, kind]) => {
      y += STEP;
      const [start = 0, end = 0] = [at[from], at[to]];
      const gap = start < end ? 7 : -7;
      // Labels are wider than some arrows, so keep them inside the drawing.
      const half = (text.length * letter) / 2 + (from === to ? 14 : 0);
      const middle = Math.min(width - half, Math.max(half, (start + end) / 2));
      if (from === to) {
        return (
          <g key={text} data-kind={kind} className="note">
            <rect x={middle - half} y={y - 26} width={half * 2} height="32" rx="16" />
            <text x={middle} y={y - 5} textAnchor="middle">
              {text}
            </text>
          </g>
        );
      }
      return (
        <g key={text}>
          <Arrow
            kind={kind}
            points={[
              [start + gap, y],
              [end - gap, y],
            ]}
          />
          <Lines x={middle} y={y - 10} lines={[text]} />
        </g>
      );
    });
    y += 12;
    return (
      <g key={name}>
        <path className="rule" d={`M0 ${top}H${width}`} />
        <Outlined>
          <text x="0" y={top - 9} className="phase">
            {name}
          </text>
        </Outlined>
        {rows}
      </g>
    );
  });
  const height = y + 6;
  return {
    size: [width, height],
    content: (
      <>
        {lanes.map((lane, index) => (
          <g key={lane}>
            <path className="lane" d={`M${at[index]} 26V${height}`} />
            <text x={at[index]} y="14" textAnchor="middle" className="lane-name">
              {lane}
            </text>
          </g>
        ))}
        {parts}
      </>
    ),
  };
}

function Sequence({ label, lanes, phases }: { label: string; lanes: string[]; phases: Phase[] }) {
  return (
    <Figure
      label={`${label} ${phases
        .map(
          ({ name, steps }) =>
            `${name}: ${steps
              .map(([from, to, text]) =>
                from === to ? `${lanes[from]}, ${text}` : `${lanes[from]} to ${lanes[to]}, ${text}`,
              )
              .join("; ")}.`,
        )
        .join(" ")}`}
      wide={drawSequence(lanes, phases, { width: 1080, at: [190, 560, 930], letter: 7.4 })}
      tall={drawSequence(lanes, phases, { width: 340, at: [48, 170, 292], letter: 6.7 })}
    />
  );
}

export function Sale() {
  return (
    <Sequence
      label="One sale and one leak."
      lanes={["Your browser", "My server", "Stellar"]}
      phases={[
        {
          name: "Ask",
          steps: [
            [0, 1, "GET /api/items/banana-cake", "plain"],
            [1, 0, "402 Payment Required, $0.10", "plain"],
          ],
        },
        {
          name: "Pay",
          steps: [
            [0, 1, "The same request, with a signature", "signed"],
            [1, 2, "pay(), and I pay the network", "money"],
            [2, 1, "9.8 cents to Marta, 0.2 to the shop", "money"],
          ],
        },
        {
          name: "Sign",
          steps: [
            [1, 0, "200 OK, a receipt and a new ID", "signed"],
            [0, 0, "Hides the ID in the copy", "signed"],
          ],
        },
        {
          name: "Trace",
          steps: [
            [0, 0, "Reads the ID from a leaked file", "signed"],
            [0, 1, "Whose ID is this?", "signed"],
            [1, 0, "An account and its payment", "plain"],
          ],
        },
      ]}
    />
  );
}

export function Auction() {
  return (
    <Sequence
      label="An auction with two bids."
      lanes={["Alice", "The contract", "Bob"]}
      phases={[
        { name: "First bid", steps: [[0, 1, "Bids $1.00, and it stays here", "money"]] },
        {
          name: "Outbid",
          steps: [
            [2, 1, "Bids $1.50", "money"],
            [1, 0, "$1.00 back, in the same transaction", "money"],
          ],
        },
        {
          name: "Time's up",
          steps: [
            [1, 1, "Pays the seller", "money"],
            [2, 2, "Gets the only copy", "signed"],
          ],
        },
      ]}
    />
  );
}

export function KeyTree() {
  return (
    <ul className="tree">
      <li>
        <Key
          name="Your account"
          what="A contract on Stellar. It has the money and a list of keys."
        />
        <ul>
          <li>
            <Key name="This device" what="A passkey. Touch ID, Face ID or a PIN opens it." />
          </li>
          <li>
            <Key name="Your phone" what="Another passkey, added with a QR code." />
          </li>
          <li>
            <Key name="12 words" what="On paper, for the day you lose the other two." />
          </li>
        </ul>
      </li>
    </ul>
  );
}

function Key({ name, what }: { name: string; what: string }) {
  return (
    <p>
      <b>{name}</b> {what}
    </p>
  );
}
