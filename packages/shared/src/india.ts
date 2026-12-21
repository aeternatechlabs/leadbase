export const states = {
  AP: "Andhra Pradesh",
  AR: "Arunachal Pradesh",
  AS: "Assam",
  BR: "Bihar",
  CG: "Chhattisgarh",
  GA: "Goa",
  GJ: "Gujarat",
  HR: "Haryana",
  HP: "Himachal Pradesh",
  JH: "Jharkhand",
  KA: "Karnataka",
  KL: "Kerala",
  MP: "Madhya Pradesh",
  MH: "Maharashtra",
  MN: "Manipur",
  ML: "Meghalaya",
  MZ: "Mizoram",
  NL: "Nagaland",
  OD: "Odisha",
  PB: "Punjab",
  RJ: "Rajasthan",
  SK: "Sikkim",
  TN: "Tamil Nadu",
  TS: "Telangana",
  TR: "Tripura",
  UP: "Uttar Pradesh",
  UK: "Uttarakhand",
  WB: "West Bengal",
  AN: "Andaman and Nicobar Islands",
  CH: "Chandigarh",
  DH: "Dadra and Nagar Haveli and Daman and Diu",
  DL: "Delhi",
  JK: "Jammu and Kashmir",
  LA: "Ladakh",
  LD: "Lakshadweep",
  PY: "Puducherry",
};
const aliases: Record<string, string> = {
  orissa: "OD",
  or: "OD",
  pondicherry: "PY",
  uttaranchal: "UK",
  "new delhi": "DL",
  "nct of delhi": "DL",
  tg: "TS",
  ct: "CG",
};
export function stateCode(value?: string | null, address?: string | null) {
  function resolve(input: string, short: boolean) {
    const key = input.trim().toLowerCase().replace(/^in-/, "").replace("&", "and");
    if (!short && key.length <= 2) return;
    return (
      Object.entries(states).find(
        ([code, name]) => code === key.toUpperCase() || name.toLowerCase() === key,
      )?.[0] ?? (Object.hasOwn(aliases, key) ? aliases[key] : undefined)
    );
  }
  const codes = new Set(
    [
      resolve(value ?? "", true),
      ...(address ?? "")
        .split(",")
        .map((part) => resolve(part.replace(/\b[1-9]\d{5}\b/g, ""), false)),
    ].filter(Boolean),
  );
  return codes.size === 1 ? ([...codes][0] ?? null) : null;
}
