/**
 * A doctor's name with a "Dr." in front, unless the staff name already
 * starts with one ("Dr. Jane Smith" stays as it is, never "Dr. Dr. ...").
 */
export function doctorDisplayName(name: string | null | undefined): string {
  const normalized = name?.trim() ?? "";
  if (!normalized) return "";
  return /^(dr\.?|doctor)\s/i.test(normalized) ? normalized : `Dr. ${normalized}`;
}
