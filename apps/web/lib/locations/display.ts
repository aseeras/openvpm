/**
 * With a single location, its name ("Main Location") only repeats the
 * practice, so appointment cards leave it out. Returns the list unchanged
 * when there are several locations or the count is not known yet.
 */
export function withoutSingleLocationName<T extends { locationName: string | null }>(
  appointments: T[],
  locationCount: number | null | undefined,
): T[] {
  if (locationCount !== 1) return appointments;
  return appointments.map((appointment) =>
    appointment.locationName ? { ...appointment, locationName: null } : appointment,
  );
}
