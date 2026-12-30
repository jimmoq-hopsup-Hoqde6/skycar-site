// Cars often seen in Australia, one entry per shape, for collecting pictures of the exact model before customers need them.
// The years are the model's Australian years, written from general knowledge rather than a dealer list. Every year of a
// shape shares one picture, so a small update to its lights or bumper isn't shown.
import type { Colour } from "../vehicle/identify.ts";
import type { Vehicle as Style } from "../quoting/vehicles.ts";

type Row = readonly [make: string, model: string, style: Style, years: string,
  /** `as`: the picture company's name for the very same car. `variant`: which body to ask for, when the model has several. */
  ask?: { as?: string; variant?: string }];
const HATCH = { variant: "Hatchback" }, SEDAN = { variant: "Sedan" };
const ROWS: readonly Row[] = [
  ["Toyota", "Hilux", "ute", "2005-2014 2015-2019 2020-2025"], ["Toyota", "RAV4", "suv", "2006-2012 2013-2018 2019-2025"], ["Toyota", "Corolla", "hatch", "2007-2011 2013-2017 2019-2026", HATCH],
  ["Toyota", "Corolla", "sedan", "2014-2018 2020-2026", SEDAN], ["Toyota", "Camry", "sedan", "2012-2016 2018-2023"], ["Toyota", "Yaris", "hatch", "2012-2019 2021-2026"], ["Toyota", "C-HR", "suv", "2017-2023"],
  ["Toyota", "LandCruiser", "suv", "2008-2020 2022-2026", { as: "Land Cruiser" }], ["Toyota", "Prado", "suv", "2010-2023", { as: "Land Cruiser Prado" }], ["Toyota", "Kluger", "suv", "2014-2020 2021-2026", { as: "Highlander" }],
  ["Toyota", "HiAce", "van", "2005-2018 2020-2026"],
  ["Ford", "Ranger", "ute", "2012-2021 2023-2026"], ["Ford", "Everest", "suv", "2016-2021 2023-2026"], ["Ford", "Escape", "suv", "2017-2019 2021-2023", { as: "Kuga" }], ["Ford", "Kuga", "suv", "2013-2016"],
  ["Ford", "Focus", "hatch", "2012-2017 2019-2022", HATCH], ["Ford", "Territory", "suv", "2005-2010 2012-2016"], ["Ford", "Falcon", "sedan", "2008-2016"], ["Ford", "Transit", "van", "2015-2026"],
  ["Mazda", "CX-5", "suv", "2012-2016 2017-2025"], ["Mazda", "CX-3", "suv", "2015-2025"], ["Mazda", "CX-30", "suv", "2020-2026"], ["Mazda", "CX-9", "suv", "2016-2023"], ["Mazda", "BT-50", "ute", "2012-2019 2021-2026"],
  ["Mazda", "3", "hatch", "2009-2013 2014-2018 2020-2026", HATCH], ["Mazda", "3", "sedan", "2009-2013 2014-2018 2020-2026", SEDAN], ["Mazda", "2", "hatch", "2008-2013 2015-2025", HATCH], ["Mazda", "6", "sedan", "2013-2023", SEDAN],
  ["Hyundai", "i30", "hatch", "2008-2011 2013-2016 2018-2026", HATCH], ["Hyundai", "i30", "sedan", "2021-2026", SEDAN], ["Hyundai", "Tucson", "suv", "2016-2020 2022-2026"], ["Hyundai", "ix35", "suv", "2010-2015"],
  ["Hyundai", "Santa Fe", "suv", "2013-2017 2019-2023 2024-2026"], ["Hyundai", "Kona", "suv", "2018-2022 2024-2026"], ["Hyundai", "Venue", "suv", "2020-2026"], ["Hyundai", "Accent", "hatch", "2012-2019", HATCH],
  ["Hyundai", "Elantra", "sedan", "2012-2015 2017-2020"], ["Hyundai", "Getz", "hatch", "2006-2011"], ["Hyundai", "iLoad", "van", "2008-2020", { as: "H1" }], ["Hyundai", "Staria", "van", "2022-2026"],
  ["Kia", "Sportage", "suv", "2011-2015 2016-2021 2022-2026"], ["Kia", "Sorento", "suv", "2010-2014 2015-2019 2021-2026"], ["Kia", "Seltos", "suv", "2020-2026"], ["Kia", "Stonic", "suv", "2021-2026"],
  ["Kia", "Cerato", "hatch", "2013-2017 2019-2024", HATCH], ["Kia", "Cerato", "sedan", "2013-2017 2019-2024", SEDAN], ["Kia", "Rio", "hatch", "2012-2016 2018-2023", HATCH], ["Kia", "Picanto", "hatch", "2018-2026"], ["Kia", "Carnival", "van", "2015-2020 2021-2026"],
  ["Mitsubishi", "Triton", "ute", "2007-2014 2016-2018 2019-2023 2024-2026", { as: "L200" }], ["Mitsubishi", "ASX", "suv", "2011-2019 2020-2024"], ["Mitsubishi", "Outlander", "suv", "2013-2020 2022-2026"], ["Mitsubishi", "Lancer", "sedan", "2008-2017", SEDAN],
  ["Mitsubishi", "Pajero", "suv", "2007-2021"], ["Mitsubishi", "Pajero Sport", "suv", "2016-2025"], ["Mitsubishi", "Eclipse Cross", "suv", "2018-2025"],
  ["Nissan", "X-Trail", "suv", "2008-2013 2014-2021 2023-2026"], ["Nissan", "Navara", "ute", "2006-2014 2016-2025"], ["Nissan", "Qashqai", "suv", "2015-2021 2023-2026"], ["Nissan", "Patrol", "suv", "2013-2026"], ["Nissan", "Pathfinder", "suv", "2014-2021"], ["Nissan", "Juke", "suv", "2014-2019 2021-2026"],
  ["Subaru", "Forester", "suv", "2013-2017 2019-2024"], ["Subaru", "XV", "suv", "2012-2016 2018-2022"], ["Subaru", "Outback", "suv", "2015-2020 2021-2024"], ["Subaru", "Impreza", "hatch", "2012-2016 2017-2022", HATCH],
  ["Honda", "CR-V", "suv", "2013-2016 2018-2022 2024-2026"], ["Honda", "HR-V", "suv", "2015-2021 2022-2026"], ["Honda", "Civic", "hatch", "2017-2020 2022-2026", HATCH], ["Honda", "Civic", "sedan", "2016-2020", SEDAN], ["Honda", "Jazz", "hatch", "2009-2013 2015-2020"],
  ["Volkswagen", "Golf", "hatch", "2009-2012 2013-2020 2022-2026", HATCH], ["Volkswagen", "Polo", "hatch", "2010-2017 2018-2026", HATCH], ["Volkswagen", "Tiguan", "suv", "2008-2015 2017-2024"], ["Volkswagen", "T-Cross", "suv", "2020-2026"], ["Volkswagen", "T-Roc", "suv", "2020-2026"],
  ["Volkswagen", "Amarok", "ute", "2011-2022 2023-2026"], ["Volkswagen", "Transporter", "van", "2016-2024"], ["Volkswagen", "Caddy", "van", "2016-2020 2021-2026"],
  ["Isuzu", "D-Max", "ute", "2012-2019 2021-2026"], ["Isuzu", "MU-X", "suv", "2014-2020 2022-2026"], ["MG", "ZS", "suv", "2018-2024"], ["MG", "HS", "suv", "2020-2023"], ["MG", "MG3", "hatch", "2018-2023 2024-2026", { as: "3" }],
  ["Suzuki", "Swift", "hatch", "2011-2016 2018-2023 2024-2026"], ["Suzuki", "Vitara", "suv", "2015-2025"], ["Suzuki", "Jimny", "suv", "2019-2026"], ["Suzuki", "Baleno", "hatch", "2016-2021"],
  ["Tesla", "Model 3", "sedan", "2019-2023 2024-2026"], ["Tesla", "Model Y", "suv", "2022-2024 2025-2026"], ["BYD", "Atto 3", "suv", "2022-2026"], ["BYD", "Shark 6", "ute", "2024-2026"], ["GWM", "Ute", "ute", "2021-2025"], ["GWM", "Haval Jolion", "suv", "2021-2025"], ["LDV", "T60", "ute", "2018-2024"],
  ["Mercedes-Benz", "GLC", "suv", "2015-2022 2023-2026"], ["Mercedes-Benz", "C-Class", "sedan", "2014-2021 2022-2026", SEDAN], ["Mercedes-Benz", "A-Class", "hatch", "2013-2017 2019-2026", HATCH], ["Mercedes-Benz", "GLA", "suv", "2014-2019 2021-2026"], ["Mercedes-Benz", "GLE", "suv", "2015-2018 2020-2026"],
  ["Mercedes-Benz", "Sprinter", "van", "2007-2017 2019-2026"], ["Mercedes-Benz", "Vito", "van", "2015-2026"], ["BMW", "X1", "suv", "2016-2021 2023-2026"], ["BMW", "X3", "suv", "2011-2016 2018-2024"], ["BMW", "X5", "suv", "2014-2017 2019-2026"], ["BMW", "3 Series", "sedan", "2012-2018 2019-2026", SEDAN], ["BMW", "1 Series", "hatch", "2012-2018 2020-2024", HATCH],
  ["Audi", "A3", "hatch", "2013-2020 2022-2026", HATCH], ["Audi", "A4", "sedan", "2016-2024", SEDAN], ["Audi", "Q3", "suv", "2012-2018 2020-2024"], ["Audi", "Q5", "suv", "2009-2016 2018-2024"], ["Audi", "Q7", "suv", "2016-2025"],
  ["Renault", "Master", "van", "2011-2023"], ["Renault", "Trafic", "van", "2015-2026"], ["Volvo", "XC40", "suv", "2018-2025"], ["Volvo", "XC60", "suv", "2018-2025"], ["Lexus", "NX", "suv", "2015-2021 2022-2026"], ["Lexus", "RX", "suv", "2016-2022 2023-2026"],
  ["Holden", "Commodore", "sedan", "2007-2012 2013-2017", SEDAN], ["Holden", "Colorado", "ute", "2012-2020"], ["Holden", "Captiva", "suv", "2011-2018"], ["Holden", "Astra", "hatch", "2017-2020", HATCH], ["Holden", "Cruze", "sedan", "2010-2016", SEDAN], ["Holden", "Barina", "hatch", "2012-2018", HATCH], ["Holden", "Trax", "suv", "2014-2020"],
];

type Shape = Readonly<{ id: string; make: string; model: string; style: Style; from: number; to: number; ask: Readonly<{ make: string; model: string; variant?: string; category?: string; year: number }> }>;
export const SHAPES: readonly Shape[] = ROWS.flatMap(([make, model, style, years, { as, variant } = {}]) => years.split(" ").map(range => {
  const [from, to] = range.split("-").map(Number);
  // The middle year is the least likely to fall in the shape before or after it.
  return { id: `${make} ${model} ${style} ${from}`, make, model, style, from, to, ask: { make, model: as ?? model, ...(variant && { variant }), ...(style === "van" && { category: "van" }), year: Math.floor((from + to) / 2) } };
}));

/**
 * Collected pictures someone looked at and found right: make, model, style and colour, as "<shape id> <colour>" (docs/GARAGE_CAR_PAGE.md).
 * The pictures are made by AI, which can draw a car it doesn't know wrongly, so a customer never sees one that isn't here.
 */
export const CHECKED: ReadonlySet<string> = new Set<string>([]);

const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
/**
 * The shape a car is, or null. A plate gives a range of years, which can start or end in the next shape, so the shape with
 * most of those years is used: another year of the same model is a small detail (Marcel's rule), another model or style isn't.
 */
export function shapeOf({ make, model, body_style, year, year_to }: { make: string; model: string; body_style?: string | null; year: number | null; year_to?: number | null }): Shape | null {
  if (year === null) return null;
  const brand = plain(make), name = plain(model), last = year_to ?? year;
  const shared = (shape: Shape) => Math.min(last, shape.to) - Math.max(year, shape.from) + 1;
  const [best] = SHAPES.filter(shape => plain(shape.make) === brand && plain(shape.model) === name && shape.style === body_style).sort((a, b) => shared(b) - shared(a));
  return best && shared(best) * 2 > last - year + 1 ? best : null;
}

/** Most common first, so every shape gets a white picture before any gets a red one. */
const COLLECTED: readonly Colour[] = ["white", "grey", "black", "silver", "blue", "red"];
export const popularLooks = COLLECTED.map(colour => SHAPES.map(shape => ({ ...shape.ask, colour })));
