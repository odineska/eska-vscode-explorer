import type { CatalogPage, CatalogParameter } from "./constructors.js";

/** This is a presentation hint for a backend-confirmed signature, not a query rewrite or parser. */
export function showSliceLastFilterHint(
  table: string, detail: Pick<CatalogPage, "found" | "parameters">, parameter: CatalogParameter,
): boolean {
  if (!detail.found || parameter.key !== "condition" || !detail.parameters?.some(value => value.key === "period")) return false;
  const parts = table.toLowerCase().split(".");
  return parts.length === 3 && !!parts[1]
    && ["informationregister", "регистрсведений"].includes(parts[0]!)
    && ["slicelast", "срезпоследних"].includes(parts[2]!);
}
