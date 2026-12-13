/**
 * Finds the price-list service that matches the visit's booked type, so
 * charge capture can offer it as a one-tap suggestion. Matching is by name
 * only (ignoring case, spacing, punctuation, and "&" vs "and"); nothing is
 * added to an invoice without the user's tap.
 */
export function normalizeServiceName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function matchBookedService<T extends { name: string }>(
  bookedTypeName: string | null | undefined,
  services: readonly T[],
): T | null {
  if (!bookedTypeName?.trim()) return null;
  const wanted = normalizeServiceName(bookedTypeName);
  if (!wanted) return null;
  const matches = services.filter(
    (service) => normalizeServiceName(service.name) === wanted,
  );
  return matches.length === 1 ? matches[0]! : null;
}
