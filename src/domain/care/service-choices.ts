// "How can we help?" The choices a customer starts from when the car scan is on. Repairs go on to mark the damage.
// Cleaning and detailing are both saved as the "cleaning" service: there is no separate detailing job kind yet.
// Anything that isn't a car skips the scan: photos and a description, then technicians send their prices (docs/OTHER_JOBS.md).
export const OTHER_CHOICE = { id: "other", title: "Something else", detail: "Caravans, boats, jet skis, signs, shelves. Anything to repair or paint", href: "/care/other", icon: "brush" } as const;
export const SERVICE_CHOICES = [
  { id: "scratch", title: "Scratch repair", detail: "Scratches, scuffs and bumpers", href: "/care/quote?for=scratch", icon: "scratch" },
  { id: "dent", title: "Dent repair", detail: "Paintless where possible", href: "/care/quote?for=dent", icon: "dent" },
  { id: "cleaning", title: "Car cleaning", detail: "Fresh inside and out", href: "/care/scan?for=cleaning", icon: "care" },
  { id: "detailing", title: "Detailing", detail: "A deeper clean and polish", href: "/care/scan?for=detailing", icon: "polish" },
  OTHER_CHOICE,
] as const;

export const CLEANING_REQUESTS = {
  cleaning: "Car cleaning, inside and out.",
  detailing: "Full detailing, inside and out.",
} as const;
export type CleaningChoice = keyof typeof CLEANING_REQUESTS;
