import { forwardRef, type ReactElement } from "react";
import { IconBase, type Icon, type IconProps, type IconWeight } from "@phosphor-icons/react";

/** Oculus's owl, the app icon's artwork without its tile, on Phosphor's
 *  `IconBase` so it takes the same `size` and `color` as the rest. One
 *  drawing for every weight: the ears, the body with the eye cut out of it,
 *  and the pupil with its glint cut out. */
// The 432×432 artwork (`public/oculus-mark.svg`), scaled into Phosphor's 256 box.
const MARK: ReactElement = (
  <g transform="translate(-3.4 -28.2) scale(0.584)">
    <path d="M346.183 221.237C393.092 185.514 419.397 108.02 405.114 103.375C390.83 98.7311 364.624 138.556 319.187 147.047C331.898 164.35 346.183 180.722 346.183 221.237Z" />
    <path d="M107.365 224.394C57.5424 189.836 30.0918 108.038 44.8922 104.803C59.6927 101.568 83.9776 142.504 131.506 147.809C128.349 151.882 107.962 178.791 107.365 224.394Z" />
    <path
      fillRule="evenodd"
      d="M333.5 432.417C333.5 432.417 345.656 258.595 346.183 221.237C346.183 180.722 331.898 164.35 319.187 147.047C299.407 122.274 269.012 103.929 228.848 103.375C185.827 102.782 152.342 120.926 131.506 147.809C128.349 151.882 107.962 178.791 107.365 224.394C108.712 285.428 120.5 432.187 120.5 432.187C145.5 432.187 170 432.417 198.33 432.187C201.469 428.764 203.591 425.39 207.801 425.39H242.002C246.211 425.39 248.517 428.746 250.946 432.417H333.5ZM152 214.357a73 73 0 1 0 146 0a73 73 0 1 0-146 0Z"
    />
    <path d="M230.72 181.68A34.25 34.25 0 1 0 258.56 211.77A20.5 20.5 0 0 1 230.72 181.68Z" />
  </g>
);
const WEIGHTS = new Map<IconWeight, ReactElement>(
  (["thin", "light", "regular", "bold", "fill", "duotone"] as const).map((w) => [w, MARK]),
);

export const OculusIcon: Icon = forwardRef<SVGSVGElement, IconProps>((props, ref) => (
  <IconBase ref={ref} {...props} weights={WEIGHTS} />
));
OculusIcon.displayName = "OculusIcon";
