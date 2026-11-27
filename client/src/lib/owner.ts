/** Owner written by the AI ("Asha", "Asha Rao", "asha") matches my first name or full name. */
export function isMine(owner: string | null, myName: string) {
  if (!owner || !myName.trim()) return false;
  const o = owner.trim().toLowerCase();
  const full = myName.trim().toLowerCase();
  const first = full.split(/\s+/)[0]!;
  return o === full || o === first || o.split(/\s+/)[0] === first;
}
