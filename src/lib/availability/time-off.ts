// Spec (#7): leave (paid, sick, other) belongs to the person and blocks every location,
// while breaks stay specific to the location where they were registered.
export function timeOffAffectingLocation(locationId: string) {
  return { OR: [{ locationId }, { type: { not: "BREAK" as const } }] };
}
