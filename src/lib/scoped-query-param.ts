/**
 * A cycle id taken from the URL, kept inside the farm you are in.
 *
 * WHY THIS EXISTS. ?flock= lets a bay card on the greenhouse
 * dashboard, or a batch on the pond page, link straight to that
 * cycle's costs or sales. The expenses and sales screens are
 * shared by all five verticals, so the id in the URL is the one
 * place a cycle from somewhere else can get in.
 *
 * Three ways it happens without anyone doing anything odd:
 *
 *   - The grower switches farm with the link still in the
 *     address bar, or opens it from history.
 *   - A link is shared between two users on different farms.
 *   - The cycle is closed and archived out of the list while
 *     the tab is still open.
 *
 * In every one of those the screen would filter by, or post
 * against, a cycle the current farm does not own. The server
 * refuses it, but a farmer reading "no expenses" for a cycle
 * that has plenty is not reassured by a 403 they never see.
 *
 * So the id is honoured only when it is one of the cycles this
 * farm actually has in front of it. Anything else falls back to
 * the whole farm, which is the same thing the screen showed
 * before any of this was added.
 */
export function scopedCycleId(
  fromUrl: string | null | undefined,
  available: ReadonlyArray<{ id: string }> | null | undefined,
): string {
  if (typeof fromUrl !== 'string' || fromUrl === '') return '';

  /**
   * NOT YET LOADED IS NOT THE SAME AS NOT ALLOWED.
   *
   * The cycles arrive a tick after the first render. Treating an
   * empty list as "this cycle is foreign" would drop a perfectly
   * good link on every single navigation, which is worse than
   * the bug being guarded against and far harder to notice,
   * because it only ever shows up as the filter quietly not
   * being applied.
   */
  if (available === null || available === undefined) return fromUrl;

  return available.some((c) => c.id === fromUrl) ? fromUrl : '';
}
