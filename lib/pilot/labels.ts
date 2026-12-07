// Display names for houses. Add a line when a new pilot home is set up.
const LABELS: Record<string, string> = {
  default: "My house",
  rex: "Rex",
}

const HOME_NAMES: Record<string, string> = {
  default: "Josh's home",
  rex: "Rex's home",
}

export function siteLabel(id: string): string {
  return LABELS[id] ?? id
}

export function homeName(id: string): string {
  return HOME_NAMES[id] ?? "Your home"
}
