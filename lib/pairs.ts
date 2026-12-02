/**
 * Who can be paired with whom («spiller godt med» and «ikke på samme lag»):
 * only players on the same team (Spond subgroup). In a main group without
 * subgroups, players who are in no subgroup can be paired with each other.
 * Pure, so the tag sheet and the server action use the same rule.
 */
export const sameTeam = (a: readonly string[], b: readonly string[]): boolean =>
  a.length || b.length ? a.some((s) => b.includes(s)) : true;
