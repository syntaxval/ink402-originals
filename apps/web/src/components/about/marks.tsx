import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useEffect, useState } from "react";
import {
  damagePicture,
  measurePicture,
  showMark,
  signPicture,
  tracePicture,
} from "../../showcase/pictures.js";
import { REGULAR_COPIES, REGULARS } from "../../showcase/regulars.js";
import { bitsOf } from "../../showcase/video.js";
import { PATTERN } from "../../showcase/watermark.js";

const PHOTO = "/showcase/summit.jpg";
/** The top of the mountain. */
const PART = { x: 250, y: 60, width: 420, height: 315 };
const COLORS = {
  Alice: [251, 191, 36],
  Bob: [56, 189, 248],
  Carol: [167, 139, 250],
} as const;
type Name = keyof typeof COLORS;

export const idOf = (slug: string, name: string) =>
  REGULAR_COPIES.find((copy) => copy.slug === slug && copy.name === name)?.autographId ?? "";

export const colorOf = (name: Name) => `rgb(${COLORS[name].join(" ")})`;

/** Addresses for blobs, for as long as they are on the page. */
function useAddress(blob: Blob | undefined) {
  const [address, setAddress] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setAddress(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return address;
}

/** A photo with a slider over it. Behind the slider is what signing really changed in it. */
export function XRay() {
  const [name, setName] = useState<Name>("Alice");
  const [at, setAt] = useState(100);
  const [isMine, setIsMine] = useState(false);
  const { data } = useQuery({
    queryKey: ["about", "mark", name],
    queryFn: () => showMark(PHOTO, idOf("matterhorn", name), COLORS[name], PART),
    staleTime: Number.POSITIVE_INFINITY,
    placeholderData: (before) => before,
    retry: false,
  });
  const plain = useAddress(data?.plain);
  const mark = useAddress(data?.mark);
  // It opens by itself once, so people see that there is something to move.
  useEffect(() => {
    if (!mark || isMine) return;
    const timer = setTimeout(() => setAt(46), 350);
    return () => clearTimeout(timer);
  }, [mark, isMine]);

  return (
    <figure className="xray">
      <div
        className="xray-stage"
        data-mine={isMine || undefined}
        style={{ "--at": `${at}%`, "--color": colorOf(name) } as CSSProperties}
      >
        {plain && <img src={plain} alt="The summit of the Matterhorn" />}
        {mark && (
          <>
            <img
              className="xray-mark"
              src={mark}
              alt={`The pattern that is hidden in ${name}'s copy`}
            />
            <span className="xray-line" />
            <input
              type="range"
              aria-label="How much of the hidden pattern to show"
              aria-valuetext={`${100 - at}% of the picture shows the pattern`}
              min="0"
              max="100"
              value={at}
              onChange={(event) => {
                setIsMine(true);
                setAt(Number(event.target.value));
              }}
            />
          </>
        )}
        <span className="xray-label">What everybody sees</span>
        <span className="xray-label is-right">Hidden in {name}'s copy</span>
      </div>
      <figcaption>
        <Choice
          legend="Whose copy"
          options={(["Alice", "Bob"] as const).map((value) => ({ value, label: `${value}'s` }))}
          value={name}
          onChange={setName}
        />
        <span>Drag the line. The pattern is real, only much brighter.</span>
      </figcaption>
    </figure>
  );
}

export function Choice<Value extends string | number>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map((option) => (
        <label key={option.value}>
          <input
            type="radio"
            name={legend}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}

/** The 64 bits of an ID as small squares. With `against`, the ones that differ are crossed out. */
export function Bits({ id, color, against }: { id: string; color: string; against?: string }) {
  const others = against ? bitsOf(against) : null;
  return (
    <span className="bits" aria-hidden="true" style={{ "--color": color } as CSSProperties}>
      {bitsOf(id).map((bit, i) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: a bit is its place.
          key={i}
          data-on={bit || undefined}
          data-wrong={(others && others[i] !== bit) || undefined}
        />
      ))}
    </span>
  );
}

export const agreeing = (a: string, b: string) => {
  const others = bitsOf(b);
  return bitsOf(a).filter((bit, i) => bit === others[i]).length;
};

const largest = Math.max(...PATTERN);

/** What is added to a block of 8 by 8 pixels for a 1 and for a 0. */
export function Blocks() {
  return (
    <div className="blocks">
      {[1, -1].map((sign) => (
        <figure key={sign}>
          <span aria-hidden="true">
            {Array.from(PATTERN, (value, i) => (
              <i
                // biome-ignore lint/suspicious/noArrayIndexKey: a pixel is its place.
                key={i}
                style={{ "--light": 0.5 + (sign * value) / largest / 2 } as CSSProperties}
              />
            ))}
          </span>
          <figcaption>
            <b>{sign > 0 ? "This is a 1" : "This is a 0"}</b>
            {sign > 0
              ? "Eight by eight pixels, a little lighter here and a little darker there."
              : "The same pattern, with light and dark swapped."}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

const CUTS = [
  { value: 0, label: "All of it" },
  { value: 0.15, label: "Cut 15%" },
  { value: 0.5, label: "Cut half" },
] as const;
const QUALITIES = [
  { value: 0.9, label: "90%" },
  { value: 0.6, label: "60%" },
  { value: 0.3, label: "30%" },
] as const;
const SCALES = [
  { value: 1, label: "Same" },
  { value: 0.75, label: "75%" },
  { value: 0.5, label: "50%" },
] as const;

const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

async function breakPicture(id: string, damage: Parameters<typeof damagePicture>[1]) {
  const broken = await damagePicture(await signPicture(PHOTO, id), damage);
  const mark = await tracePicture(broken, [await measurePicture(PHOTO)]);
  return { broken, found: mark.autographId, confidence: mark.confidence };
}

/** The visitor damages a signed photo, and the app's own reader looks for the ID. */
export function BreakIt() {
  const [id] = useState(randomId);
  const [cut, setCut] = useState<number>(0.15);
  const [quality, setQuality] = useState<number>(0.6);
  const [scale, setScale] = useState<number>(1);
  const { data, error, isFetching } = useQuery({
    queryKey: ["about", "break", id, cut, quality, scale],
    queryFn: () => breakPicture(id, { cut, quality, scale }),
    staleTime: Number.POSITIVE_INFINITY,
    placeholderData: (before) => before,
    retry: false,
  });
  const address = useAddress(data?.broken);
  const isFound = data?.found === id;

  return (
    <div className="try">
      <h4>Try to break it</h4>
      <p>
        This photo was just signed with the ID <code>{id}</code>. Ruin it, and see if the ID is
        still there. It's the app's real code, and it runs in your browser.
      </p>
      <div className="try-choices">
        <Choice legend="Crop" options={CUTS} value={cut} onChange={setCut} />
        <Choice legend="JPEG quality" options={QUALITIES} value={quality} onChange={setQuality} />
        <Choice legend="Size" options={SCALES} value={scale} onChange={setScale} />
      </div>
      {error && <p role="alert">{error.message}</p>}
      <div className="try-result" data-busy={isFetching || undefined}>
        <div>{address && <img src={address} alt="The damaged copy" />}</div>
        {data && (
          <div aria-live="polite">
            <p className="verdict" data-found={isFound}>
              {isFound ? "Still there" : "Lost"}
            </p>
            {isFound ? (
              <>
                <Bits id={id} color="var(--gold)" />
                <p>
                  The reader found <code>{data.found}</code>, with a confidence of{" "}
                  {Math.round(data.confidence * 100)}%.
                </p>
              </>
            ) : (
              <p>
                The reader found nothing, so it names nobody. That's better than naming the wrong
                person.
              </p>
            )}
            <p>
              <small>{Math.round(data.broken.size / 1024)} KB on disk</small>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/** The film as two rails of 64 slices, and the way one buyer's copy goes through them. */
export function Slices() {
  const [name, setName] = useState<Name>("Alice");
  const bits = bitsOf(idOf("ink402-promo", name));
  return (
    <figure className="slices" style={{ "--color": colorOf(name) } as CSSProperties}>
      <Choice
        legend="Copy of"
        options={REGULARS.map((value) => ({ value, label: value }))}
        value={name}
        onChange={setName}
      />
      {(["A", "B"] as const).map((version, row) => (
        <div key={version}>
          <b>{version}</b>
          <span aria-hidden="true">
            {bits.map((bit, i) => (
              <i
                // biome-ignore lint/suspicious/noArrayIndexKey: a slice is its place.
                key={i}
                data-on={bit === row || undefined}
              />
            ))}
          </span>
        </div>
      ))}
      <figcaption>
        {name}'s film starts with{" "}
        {bits
          .slice(0, 8)
          .map((bit) => (bit ? "B" : "A"))
          .join(", ")}{" "}
        and goes on like that. All 64 letters together are the ID.
      </figcaption>
    </figure>
  );
}
