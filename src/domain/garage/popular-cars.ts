// Cars often seen in Australia, one entry per shape, for collecting sample pictures before customers need them.
// The years are the model's Australian years, written from general knowledge rather than a dealer list. Every year of a
// shape shares one picture, so a small update to its lights or bumper isn't shown.
import type { Colour } from "../vehicle/identify.ts";

type Shape = readonly [make: string, model: string, from: number, to: number];
const SHAPES: readonly Shape[] = [
  ["Toyota", "Hilux", 2015, 2025], ["Ford", "Ranger", 2022, 2026], ["Ford", "Ranger", 2012, 2021], ["Toyota", "RAV4", 2019, 2025], ["Toyota", "RAV4", 2013, 2018],
  ["Toyota", "Corolla", 2019, 2026], ["Toyota", "Corolla", 2013, 2018], ["Mazda", "CX-5", 2017, 2025], ["Mazda", "CX-5", 2012, 2016], ["Mazda", "3", 2019, 2026], ["Mazda", "3", 2014, 2018],
  ["Hyundai", "i30", 2017, 2026], ["Hyundai", "i30", 2012, 2016], ["Hyundai", "Tucson", 2021, 2026], ["Hyundai", "Tucson", 2015, 2020], ["Mitsubishi", "Triton", 2015, 2023], ["Mitsubishi", "ASX", 2010, 2024],
  ["Mitsubishi", "Outlander", 2022, 2026], ["Mitsubishi", "Outlander", 2013, 2021], ["Kia", "Sportage", 2022, 2026], ["Kia", "Sportage", 2016, 2021], ["Kia", "Cerato", 2018, 2024],
  ["Nissan", "X-Trail", 2014, 2021], ["Nissan", "Navara", 2015, 2025], ["Subaru", "Forester", 2019, 2024], ["Isuzu", "D-Max", 2021, 2026], ["Isuzu", "D-Max", 2012, 2019], ["MG", "ZS", 2017, 2024],
  ["Toyota", "Camry", 2018, 2024], ["Volkswagen", "Golf", 2013, 2020], ["Tesla", "Model Y", 2022, 2024], ["Tesla", "Model 3", 2019, 2023], ["BMW", "X5", 2019, 2026],
];
/** Most common first, so every shape gets a white picture before any gets a red one. */
const COLLECTED: readonly Colour[] = ["white", "grey", "black", "silver", "blue", "red"];
const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const middle = (from: number, to: number) => Math.floor((from + to) / 2);

/** The shape a car of that year has, written the way its picture is saved. Null for a car that isn't on the list. */
export function popularShape(make: string, model: string, year: number) {
  const shape = SHAPES.find(([a, b, from, to]) => plain(a) === plain(make) && plain(b) === plain(model) && year >= from && year <= to);
  return shape ? { make: shape[0], model: shape[1], year: middle(shape[2], shape[3]) } : null;
}
export const popularLooks = COLLECTED.map(colour => SHAPES.map(([make, model, from, to]) => ({ make, model, year: middle(from, to), colour })));
