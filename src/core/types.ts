export type Box = { x: number; y: number; width: number; height: number };

/** An SVG normalized by resvg: shapes are paths with paint attributes, no CSS or <use>. */
export type Art = {
  /** viewBox size; `box` and `body` use these units, origin 0 0. */
  width: number;
  height: number;
  /** Painted area. */
  box: Box;
  /** Content of <defs> without the tags; "" when there is none. Ids carry the load prefix. */
  defs: string;
  /** Everything else inside <svg>. */
  body: string;
  hasGradient: boolean;
};

export const LAYOUTS = ["icon", "wordmark", "horizontal", "stacked"] as const;
export type Layout = (typeof LAYOUTS)[number];

export const SCHEMES = [
  "color-on-dark",
  "color-dark",
  "color-light",
  "white",
  "black",
] as const;
/** White and black without the label: only the content of a plate stays. */
export const NOPLATE_SCHEMES = ["white-noplate", "black-noplate"] as const;
export type Scheme =
  (typeof SCHEMES)[number] | (typeof NOPLATE_SCHEMES)[number];

export const DARK_BACKGROUND = "#0f1115";

export type Composed = { svg: string; width: number; height: number };

export type KitFile = { path: string; data: Uint8Array };
export type Kit = { files: KitFile[]; warnings: string[] };
