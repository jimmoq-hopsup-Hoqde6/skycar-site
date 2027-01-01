// What a cleaning package covers and what it doesn't, the same way everywhere (D-042).
import { AppIcon } from "@/components/app-icon";
import type { CLEANING_PACKAGES } from "@/domain/care/cleaning.mjs";

type Package = (typeof CLEANING_PACKAGES)[number];

/** `folded`: a long list opens with a tap. */
export function CleaningIncludes({ item, folded = false }: { item: Package; folded?: boolean }) {
  const list = <ul className="clean-includes">{item.includes.map(line => <li key={line}><AppIcon name="check"/>{line}</li>)}</ul>;
  const not = <p className="clean-leaves"><strong>Not included:</strong> {item.leaves}.</p>;
  return folded ? <details className="clean-more"><summary>See all {item.includes.length} things included</summary>{list}{not}</details> : <>{list}{not}</>;
}
