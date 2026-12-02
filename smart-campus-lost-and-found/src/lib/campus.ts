// Only emails from this domain (and its subdomains, like khi.iba.edu.pk) can sign up.
// Leave empty to accept any email address.
export const CAMPUS_EMAIL_DOMAIN: string = "iba.edu.pk";

export function isCampusEmail(email: string) {
  if (!CAMPUS_EMAIL_DOMAIN) return true;
  const host = email.trim().toLowerCase().split("@")[1] ?? "";
  const domain = CAMPUS_EMAIL_DOMAIN.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

// Max ranked matches shown per lost item on the dashboard.
export const MATCHES_PER_ITEM = 5;

export const CAMPUS_LOCATIONS = [
  "Tabba Academic Block",
  "Aman Building",
  "Adamjee Academic Block",
  "Fauji Foundation Building",
  "Alumni Student Center",
  "Cricket Ground",
  "Football Ground",
] as const;

export const CAMPUS_LOCATIONS_BY_CAMPUS = {
  "Main Campus": CAMPUS_LOCATIONS,
  "City Campus": ["Amman Tower", "Faisal Academic Block", "HBL Academic Center", "Pepsi Cafe"],
} as const;

export type CampusName = keyof typeof CAMPUS_LOCATIONS_BY_CAMPUS;

export function formatCampusLocation(campus: CampusName, location: string) {
  return campus === "City Campus" ? `${campus} - ${location}` : location;
}
