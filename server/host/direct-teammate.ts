export function directlyAddressedTeammate<T extends { id: string; name: string }>(text: string, tagged: readonly T[]): T | undefined {
  const [teammate] = tagged;
  if (!teammate || tagged.length !== 1) return undefined;
  const address = "@" + teammate.name.normalize("NFKC").toLowerCase();
  const line = text.trimStart().normalize("NFKC");
  if (!line.toLowerCase().startsWith(address)) return undefined;
  const request = line.slice(address.length);
  if (!/^[\s,:،—]/u.test(request)) return undefined;
  if (/\b(?:coordinate|delegate|verification|verify|cross.check|synthesi[sz]e|combine|independently|review|compare)\b|(?:نس[ّ]?ق|فو[ّ]?ض|تحق[ّ]?ق|راجع|قارن|ادمج)/iu.test(request)) return undefined;
  return request.replace(/^[\s,:،—]+/u, "").length ? teammate : undefined;
}

