// Det rapporten består av: akseptansekriterier med resultat, og reproduserbare funn.
// Begge MÅ vise til faktiske kall (#ID fra http_request), så rapporten kan vise nøyaktig forespørsel og svar
// fra loggen i stedet for modellens egen gjengivelse.
import { z } from "zod";
import type { Session } from "../agent/session.js";
import { defineTool, type Tool } from "./define.js";

const missingCalls = (calls: number[], s: Session) => calls.filter((id) => !s.hasCall(id));

export const recordCheck = defineTool({
  name: "record_check",
  countsAsStep: false,
  description:
    "Registrer resultatet for ett akseptansekriterium. `criterion`: én kort linje i klarspråk om funksjonaliteten. " +
    "`coverage`: hvordan kallene traff den ENDREDE kodestien (f.eks. 'limit=2 ga 4 sider, siste side full'). " +
    "Kan du ikke forklare det, er result 'ikke testet'. " +
    "`source`: f.eks. 'issue #4732', 'PR-beskrivelse' eller 'utledet'. `actual`: én kort setning om hva svaret viste. " +
    "`calls`: kall-ID-ene (#) som beviser resultatet.\n" +
    "Ved 'ikke testet' gjelder egne krav til innholdet (det vises i rapporten): `actual` = konkret årsak, med " +
    "kall-ID (f.eks. 'PDP svarte Indeterminate (#6, #7) fordi ressursen mangler policy'), og `coverage` = hva som " +
    "skal til for å teste (f.eks. 'en ressurs med policy for read', 'to samtidige kall', 'firma med klient'). " +
    "Aldri generiske formuleringer som 'rakk ikke'.\n" +
    "'ikke aktiv': funksjonaliteten finnes ikke i miljøet ennå (flagg av, ikke deployet - f.eks. 404 på den nye " +
    "ruten mens en kjent rute svarer). Krever kallet som viser det. Da skannes endringen automatisk på nytt senere. " +
    "Bruk det bare for miljøet, aldri for noe du ikke rakk.\n" +
    "`kind`: 'krav' for akseptansekriterier. 'uautorisert' for tilgangstesten som er påkrevd i hver økt: en " +
    "EKSISTERENDE bruker eller part uten tilgang (ingen relasjon, feil rolle, annen virksomhet) prøver " +
    "funksjonaliteten. Ugyldige eller ikke-eksisterende UUID-er tester validering, ikke tilgang, og teller ikke. " +
    "Et testet 'uautorisert'-krav må vise til kall fra minst to brukere: en som SKAL ha tilgang (positiv kontroll) " +
    "og en som ikke skal. `coverage`: hvem som ikke skal ha tilgang, og hvorfor.",
  strict: true,
  input: z.strictObject({
    criterion: z.string(),
    kind: z.enum(["krav", "uautorisert"]),
    coverage: z.string(),
    source: z.string(),
    result: z.enum(["bestått", "feilet", "ikke testet", "ikke aktiv"]),
    expected: z.string(),
    actual: z.string(),
    calls: z.array(z.number().int()),
  }),
  label: (i) => `${i.kind === "uautorisert" ? "🔒" : "📋"} [${i.result}] ${i.criterion}`,
  run: (check, s) => {
    const missing = missingCalls(check.calls, s);
    if (missing.length) return { content: `Ukjente kall-ID-er: ${missing.join(", ")}`, isError: true };
    if (check.result !== "ikke testet" && check.calls.length === 0) {
      return {
        content:
          check.result === "ikke aktiv"
            ? "'ikke aktiv' må vise til kallet som viser at funksjonaliteten mangler i miljøet (calls)."
            : "Et testet krav må vise til minst ett kall (calls).",
        isError: true,
      };
    }
    if (check.kind === "uautorisert" && (check.result === "bestått" || check.result === "feilet")) {
      const users = new Set(s.httpLog.filter((e) => check.calls.includes(e.id)).map((e) => e.user));
      if (users.size < 2) {
        return {
          content:
            "En tilgangstest ('uautorisert') må vise til kall fra minst to brukere: en positiv kontroll med en " +
            "bruker som SKAL ha tilgang, og samme kall med en eksisterende bruker som IKKE skal ha det. " +
            `Kallene her er fra ${users.size} bruker. Bytt bruker (switch_user/pick_test_user/use_test_user) og ` +
            "prøv igjen, eller registrer 'ikke testet' med årsak.",
          isError: true,
        };
      }
    }
    // Samme krav registrert på nytt (f.eks. etter et nytt forsøk) erstatter det gamle.
    const key = (c: { criterion: string }) => c.criterion.trim().toLowerCase();
    const existing = s.checks.findIndex((c) => key(c) === key(check));
    if (existing >= 0) {
      s.checks[existing] = check;
      return { content: `Krav ${existing + 1} oppdatert.` };
    }
    s.checks.push(check);
    return { content: `Krav ${s.checks.length} registrert.` };
  },
});

export const reportFinding = defineTool({
  name: "report_finding",
  countsAsStep: false,
  description:
    "Rapporter et reelt avvik som en utvikler skal kunne reprodusere. Kun faktiske feil med bevis - ikke " +
    "kosmetikk, stil eller spekulasjon. `title`: kort. `expected`/`actual`: korte fraser (f.eks. '201', '500 FormatException'). " +
    "`calls`: kall-ID-ene (#) som reproduserer feilen, i rekkefølge - forespørsel og svar hentes automatisk fra loggen. " +
    "Søk med known_issues først. `knownIssue`: nummeret på issuen i altinn-auth hvis feilen allerede er meldt, ellers null.",
  strict: true,
  input: z.strictObject({
    title: z.string(),
    severity: z.enum(["kritisk", "høy", "middels", "lav"]),
    criterion: z.string(),
    expected: z.string(),
    actual: z.string(),
    calls: z.array(z.number().int()),
    knownIssue: z.number().int().nullable(),
  }),
  label: (i) => `🐞 ${i.title}${i.knownIssue ? ` (kjent: #${i.knownIssue})` : ""}`,
  run: (finding, s) => {
    if (finding.calls.length === 0) return { content: "Et funn må vise til minst ett kall (calls).", isError: true };
    const missing = missingCalls(finding.calls, s);
    if (missing.length) return { content: `Ukjente kall-ID-er: ${missing.join(", ")}`, isError: true };
    s.findings.push(finding);
    return { content: `Funn #${s.findings.length} registrert.` };
  },
});

export const resultTools: Tool[] = [recordCheck, reportFinding];
