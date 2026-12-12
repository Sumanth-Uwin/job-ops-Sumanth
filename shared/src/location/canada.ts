// Decides whether a posting's location text places it in Canada.
// Province codes are matched case-sensitively so that words like "on" in
// "on-site" are not read as Ontario.

const COUNTRY_WORD = /\bcanada\b/i;
const PROVINCE_CODE =
  /(^|[\s,(/-])(ON|BC|QC|AB|MB|SK|NS|NB|NL|PE|NT|YT|NU)(?=$|[\s,)/.-]|\d)/;
const CANADIAN_PLACE =
  /toronto|vancouver|montr[eé]al|ottawa|calgary|edmonton|waterloo|kitchener|cambridge, on|quebec|québec|winnipeg|halifax|victoria|mississauga|markham|oakville|burlington|richmond hill|hamilton, on|london, on|regina|saskatoon|fredericton|moncton|st\. john'?s|kanata|guelph|sudbury|barrie|windsor, on/i;

export function isCanadianLocation(text: string): boolean {
  if (!text) return false;
  return (
    COUNTRY_WORD.test(text) ||
    PROVINCE_CODE.test(text) ||
    CANADIAN_PLACE.test(text)
  );
}

export const CANADIAN_PROVINCES: Readonly<Record<string, string>> = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};

// Returns the province codes a location text names, by code (case-sensitive,
// like PROVINCE_CODE above) or by full name (case-insensitive).
export function findCanadianProvinceCodes(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  const codePattern = new RegExp(PROVINCE_CODE.source, "g");
  for (const match of text.matchAll(codePattern)) {
    found.add(match[2]);
  }
  const lower = text.toLowerCase();
  for (const [code, name] of Object.entries(CANADIAN_PROVINCES)) {
    if (lower.includes(name.toLowerCase())) found.add(code);
  }
  return [...found];
}
