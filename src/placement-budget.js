import { citationBudget, maxCandidates, minorUnits } from "./discovery-contract.js";

export function parseScenario(raw, options, CliError) {
  const invalid = () => { throw new CliError("invalid_input",
    "Use a project-scoped JSON budget with USD, EUR or ARS, 1–12 months and up to 16 distinct ranked pages.",2); };
  let input;
  try { input = JSON.parse(raw); } catch { invalid(); }
  if (input?.hostname !== options.project || !["USD","EUR","ARS"].includes(input.currency) ||
      minorUnits(input.budget) === null || !Number.isInteger(input.months) || input.months < 1 || input.months > 12 ||
      !Array.isArray(input.offers) || !input.offers.length || input.offers.length > maxCandidates ||
      (input.question != null && input.question !== options.question)) invalid();
  const offers = new Map();
  for (const offer of input.offers) {
    if (typeof offer?.page !== "string" || !offer.page || offers.has(offer.page) ||
        (offer.currency != null && offer.currency !== input.currency) ||
        (offer.monthly !== undefined && typeof offer.monthly !== "boolean")) invalid();
    const amount = offer.amount ?? "";
    if (amount !== "" && minorUnits(amount) === null) invalid();
    offers.set(offer.page,{amount,monthly:offer.monthly ?? false});
  }
  return {offers,currency:input.currency,budget:input.budget,months:input.months};
}

export function modelBudget({offers,currency,budget,months}, ranked, completed, CliError) {
  const evidence = new Set(ranked.map(row => row.page));
  if ([...offers.keys()].some(page => !evidence.has(page)))
    throw new CliError("unmatched_page","Use exact page values from citations for the same project and question.",2);
  const result = citationBudget(ranked,offers,budget,months);
  return {...result,currency,unit:"minor",remaining:result.cap-result.total,completed,
    coverage:completed ? result.count/completed : null,
    interpretation:"Distinct historical answers citing selected pages. No forecast, purchase or publication."};
}

export function renderBudget({hostname,question,simulation:s}) {
  const money = amount => s.currency+" "+(amount/100).toFixed(2);
  return [hostname,question ?? "All eligible questions",
    s.count+" of "+s.completed+" completed answers · "+money(s.total)+" of "+money(s.cap)+" · "+s.months+" months",
    ...s.picks.map(p => p.page+" · "+money(p.cost)+" · "+p.additional.length+" additional answers"),
    ...s.missing.map(page => "Unknown fee · "+page),
    ...s.over.map(page => "Over budget · "+page),
    ...s.skipped.map(page => "Outside selected set · "+page),s.interpretation];
}
