/** "Group A" -> { label: "Group", big: "A" }; "Semi-final 1" -> { label: "Semi-final", big: "1" }; "Final" -> { label: "", big: "Final" }. */
export function splitSlot(name: string): { label: string; big: string } {
  const m = /^(.*\S)\s+(\S{1,2})$/.exec(name.trim());
  if (m) return { label: m[1], big: m[2] };
  return { label: '', big: name };
}
