import type { AgentResult } from "../agent/loop.js";
import type { Check, HttpLogEntry } from "../agent/session.js";
import type { TestUser } from "../altinn/test-users.js";

// Rapporten er bevisst kort: en punktliste over hva som er verifisert (mot akseptansekriterier der de finnes)
// og eventuelle funn. Reproduksjon (curl + svar) ligger sammenfoldet under hvert funn.
// Forespørsler og svar hentes fra HTTP-loggen (fasit), ikke fra modellens tekst.

/** Funn som ikke er meldt i altinn-auth fra før - bare de holder issuen åpen til vurdering. */
export const newFindings = (findings: AgentResult["findings"]) => findings.filter((f) => !f.knownIssue).length;

const isAccessCheck = (c: Check) => c.kind === "uautorisert";
const tested = (c: Check) => c.result === "bestått" || c.result === "feilet";

/** Er noe ikke aktivt i miljøet ennå (flagg av, ikke deployet)? Da skal endringen skannes på nytt senere. */
export const needsRescan = (checks: Check[]) => checks.some((c) => c.result === "ikke aktiv");

/** Har økten testet tilgang med en bruker som IKKE skal ha det? Påkrevd for alle features. */
export const hasAccessTest = (checks: Check[]) => checks.some((c) => isAccessCheck(c) && tested(c));

/** Statuslinjen i issueteksten: skiller helt testet fra delvis, ikke aktiv og ikke testet. */
export function runStatus(checks: Check[]): string {
  const done = checks.filter(tested).length;
  if (done === 0) return needsRescan(checks) ? "🔁 Ikke aktiv i miljøet ennå" : "⚪ Ikke testet";
  // Tilgangstesten er et eget krav: mangler den, er økten ikke ferdig testet uansett hva resten viser.
  const total = checks.length + (hasAccessTest(checks) || checks.some(isAccessCheck) ? 0 : 1);
  if (done < total) {
    const notes = [needsRescan(checks) && "resten ikke aktiv ennå", !hasAccessTest(checks) && "mangler tilgangstest"]
      .filter(Boolean)
      .join(", ");
    return `🟡 Delvis testet (${done} av ${total} krav${notes ? ` – ${notes}` : ""})`;
  }
  return "✅ Testet";
}

export function renderReport(
  result: AgentResult,
  meta: { env: string; model: string; title?: string; runUrl?: string; testUsers?: TestUser[] },
): string {
  const byId = new Map(result.httpLog.map((e) => [e.id, e]));

  const line = (c: Check) => {
    const lock = isAccessCheck(c) ? "🔒 " : "";
    if (c.result === "bestått") return `- ✅ ${lock}${c.criterion}`;
    if (c.result === "feilet") return `- ❌ ${lock}${c.criterion} – ${c.actual}`;
    if (c.result === "ikke aktiv") return `- 🔁 Ikke aktiv ennå: ${lock}${c.criterion} – ${c.actual}`;
    return `- ⚪ Ikke testet: ${lock}${c.criterion} – ${c.actual}${c.coverage ? ` Trengs: ${c.coverage}` : ""}`;
  };
  // Tilgangstesten skal alltid stå i rapporten - også når den mangler, så det ikke glipper.
  const missingAccess =
    result.checks.some((c) => c.result !== "ikke aktiv") && !result.checks.some(isAccessCheck)
      ? [
          "- ⚪ Ikke testet: 🔒 Bruker uten tilgang avvises – ingen tilgangstest med en bruker som ikke skal ha tilgang.",
        ]
      : [];
  const verified = result.checks.length
    ? [...result.checks.map(line), ...missingAccess]
    : ["- Ingenting ble verifisert."];

  const findings = result.findings.length
    ? result.findings.map((f) => {
        const calls = f.calls.map((id) => byId.get(id)).filter((e): e is HttpLogEntry => Boolean(e));
        return [
          `- 🐞 **${f.title}** (${f.severity})`,
          `  - **Forventet:** ${f.expected}`,
          `  - **Faktisk:** ${f.actual}`,
          ...(f.knownIssue
            ? [
                `  - **Kjent bug:** [altinn-auth ${f.knownIssue}](https://redirect.github.com/Altinn/altinn-auth/issues/${f.knownIssue})`,
              ]
            : []),
          "  <details><summary>Reproduser</summary>",
          "",
          ...calls.flatMap((e) => reproduce(e)),
          "  </details>",
        ].join("\n");
      })
    : ["- Ingen"];

  // Fødselsnummer settes inn her, etter kjøringen - modellen ser det aldri. Med pid kan man logge inn med TestID
  // direkte, uten å slå opp brukeren i registeret. Bare syntetiske brukere fra testdatakatalogen.
  const testdata = (meta.testUsers ?? [])
    .filter((u) => u.pid && u.fromCatalog)
    .map((u) => `${u.alias} (${u.category}): pid ${u.pid}${u.userId ? ` · userId ${u.userId}` : ""}`);

  return [
    `### 🕵️ ${meta.title ?? "Son of Vegard"} · ${meta.env}`,
    "",
    ...(testdata.length ? [`**Testdata:** ${testdata.join("; ")}`, ""] : []),
    "**Verifisert**",
    ...verified,
    "",
    "**Funn**",
    ...findings,
    "",
    `<sub>${[
      meta.model,
      `${result.httpLog.length} kall`,
      Number.isNaN(result.costUsd) ? "pris ukjent" : `$${result.costUsd.toFixed(2)}`,
      meta.runUrl && `[logg](${meta.runUrl})`,
    ]
      .filter(Boolean)
      .join(" · ")}</sub>`,
  ].join("\n");
}

function reproduce(e: HttpLogEntry): string[] {
  const headers = [
    `Authorization: Bearer ${e.auth}`,
    ...Object.entries(e.requestHeaders).map(([k, v]) => `${k}: ${v}`),
  ];
  const curl = [
    `curl -i -X ${e.method} '${e.url}'`,
    ...headers.map((h) => `  -H '${h.replaceAll("'", "'\\''")}'`),
    ...(e.requestBody ? [`  --data '${e.requestBody.replaceAll("'", "'\\''")}'`] : []),
  ].join(" \\\n");
  return [
    `  Svar: **${e.status}**${e.contentType ? ` (${e.contentType})` : ""}`,
    "",
    "  ```bash",
    ...curl.split("\n").map((l) => `  ${l}`),
    "  ```",
    "",
    "  ```",
    ...e.responseExcerpt
      .slice(0, 800)
      .split("\n")
      .map((l) => `  ${l}`),
    "  ```",
    "",
  ];
}
