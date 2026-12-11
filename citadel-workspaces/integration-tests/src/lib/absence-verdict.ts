/**
 * Whether an item missing from a peer's listing shows that a deletion reached that peer.
 *
 * "Not listed" is also what a peer shows when the item never arrived, so a check for
 * absence alone passes when nothing propagated at all. test:revfs:peer printed
 * "Bob sees gone: PASS" in a run where Bob never saw the folder in the first place.
 */
export function absenceShowsDeletion(listedBefore: boolean, absentAfter: boolean): boolean {
  return listedBefore && absentAfter;
}
