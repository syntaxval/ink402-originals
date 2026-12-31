/**
 * Three made-up buyers for the leak game, so there is somebody to suspect. They never paid, and the
 * server doesn't know them.
 */
export const REGULARS = ["Alice", "Bob", "Carol"] as const;

export interface Regular {
  name: string;
  slug: string;
  autographId: string;
}

const IDS = {
  "ink402-promo": ["a11ce0f3916d2b58", "b0b5ca4e1eaf0402", "ca401c3b72d95e16"],
  "banana-cake": ["a11ce7258b0de49c", "b0b2f61d93ac5e70", "ca4018e6f5273bd4"],
  frost: ["a11ce5e07c4b91d3", "b0b61f8a29d3c57e", "ca4019b2f06ae48d"],
  matterhorn: ["a11ce49bd2067fe1", "b0b9831ce57fa24d", "ca401da70b8c6f39"],
} as const;

export const REGULAR_COPIES: readonly Regular[] = Object.entries(IDS).flatMap(([slug, ids]) =>
  ids.map((autographId, i) => ({ slug, autographId, name: REGULARS[i] as string })),
);
