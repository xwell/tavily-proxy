const REGION_ALIASES: Record<string, string> = {
  us: "US",
  usa: "US",
  uk: "GB",
  gb: "GB",
  gbr: "GB",
  cn: "CN",
  chn: "CN",
  prc: "CN",
  jp: "JP",
  jpn: "JP",
  de: "DE",
  deu: "DE",
  ger: "DE",
  fr: "FR",
  fra: "FR",
  au: "AU",
  aus: "AU",
  ca: "CA",
  can: "CA",
  in: "IN",
  ind: "IN",
  sg: "SG",
  sgp: "SG",
  ae: "AE",
  are: "AE",
  uae: "AE",
  kr: "KR",
  kor: "KR"
};

const REGION_DISPLAY_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

export function normalizeCountryValue(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  const compact = trimmed.toLowerCase().replace(/[^a-z]/g, "");
  if (compact.length > 0 && compact.length <= 3) {
    const regionCode = REGION_ALIASES[compact] ?? compact.toUpperCase();
    const displayName = REGION_DISPLAY_NAMES.of(regionCode);
    if (displayName && displayName !== "Unknown Region") {
      return displayName;
    }
    return undefined;
  }

  const normalizedName = trimmed
    .split(/\s+/)
    .map((part) => {
      if (part.length === 0) {
        return part;
      }
      return part[0].toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(" ");

  return normalizedName;
}
