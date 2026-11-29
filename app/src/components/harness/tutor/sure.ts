/**
 * How sure's colour, by the number alone: red to 25, yellow below 75, light
 * green below 100 and green at 100. The card's bar and the panel's slider
 * share it; the class names are whole so Tailwind finds them.
 */
const level = (value: number) => (value <= 25 ? 0 : value < 75 ? 1 : value < 100 ? 2 : 3);

const FILL = ["bg-destructive", "bg-chart-3", "bg-success/55", "bg-success"];

const SLIDER = [
  "[&_[data-slot=slider-range]]:bg-destructive [&_[data-slot=slider-thumb]]:border-destructive",
  "[&_[data-slot=slider-range]]:bg-chart-3 [&_[data-slot=slider-thumb]]:border-chart-3",
  "[&_[data-slot=slider-range]]:bg-success/55 [&_[data-slot=slider-thumb]]:border-success/55",
  "[&_[data-slot=slider-range]]:bg-success [&_[data-slot=slider-thumb]]:border-success",
];

export const sureFill = (value: number) => FILL[level(value)];

export const sureSlider = (value: number) => SLIDER[level(value)];
