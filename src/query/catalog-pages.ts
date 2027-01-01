import type { CatalogPage } from "./constructors.js";

/** The backend returns visible temporary tables on the first page only. They belong to the same statement, not to each physical page. */
export function mergeCatalogPage(previous: CatalogPage | undefined, page: CatalogPage, offset: number | undefined, previousSearch: string | undefined, nextSearch: string | undefined): CatalogPage {
  if (!offset || (previousSearch ?? "") !== (nextSearch ?? "") || !previous || previous.contextFingerprint !== page.contextFingerprint) return page;
  return {
    ...page,
    tables: [...previous.tables, ...page.tables],
    ...(previous.temporaryTables === undefined ? {} : { temporaryTables: previous.temporaryTables }),
  };
}
