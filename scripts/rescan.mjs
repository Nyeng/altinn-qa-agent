// Ny skanning av det som ikke kunne testes ennå, så ingenting glipper:
//   - funksjonalitet som ikke er aktiv i miljøet (flagg av, ikke deployet) - rapporten har krav som «ikke aktiv»
//   - økter som feilet
//   - PR-er bak backend-flagg der ingen har krysset av: de prøves automatisk som en sonde
// Forespørselen (<!-- snoken:{...} --> i issueteksten) får en teller og et tidspunkt for neste forsøk, med
// økende avstand (1, 2, 3, 3 ... døgn). Etter MAX forsøk gis det opp synlig: issuen åpnes med etiketten
// «ikke-testet», så den må ses på manuelt i stedet for å forsvinne blant de lukkede.
//
// Rene funksjoner - GitHub-kallene ligger i publish.mjs og poll-altinn-auth.mjs.

export const RESCAN_HOURS = Number(process.env.SNOKEN_RESCAN_HOURS || 24);
export const MAX_RESCANS = Number(process.env.SNOKEN_MAX_RESCANS || 8);
export const MISSED_LABEL = "ikke-testet";
export const WAITING_LABEL = "snoken-venter";

const META_RE = /<!-- snoken:(.*) -->/;

/** Forespørselen fra issueteksten, eller undefined (f.eks. manuelle økter uten metadata). */
export function readRequest(body) {
  const meta = (body ?? "").match(META_RE)?.[1];
  return meta ? JSON.parse(meta) : undefined;
}

/** Issueteksten med oppdatert forespørsel. */
export const writeRequest = (body, req) => body.replace(META_RE, `<!-- snoken:${JSON.stringify(req)} -->`);

/**
 * Planlegg neste forsøk. `reason`: "ikke-aktiv" | "feil" | "flagg".
 * @returns {{ req: object, giveUp: boolean, status: string }}
 */
export function scheduleRescan(req, reason, now = new Date()) {
  const rescans = (req.rescans ?? 0) + 1;
  const what = { "ikke-aktiv": "Ikke aktiv i miljøet ennå", feil: "Økten feilet", flagg: "Flagget er ikke på ennå" }[
    reason
  ];
  if (rescans > MAX_RESCANS) {
    const { rescanAfter, ...rest } = req;
    return {
      req: { ...rest, rescans, gaveUp: reason },
      giveUp: true,
      status: `⚠️ ${what} etter ${MAX_RESCANS} nye forsøk - må følges opp manuelt (kommenter /snoken for å prøve igjen).`,
    };
  }
  const after = new Date(now.getTime() + RESCAN_HOURS * Math.min(rescans, 3) * 3600_000);
  return {
    req: { ...req, rescans, rescanAfter: after.toISOString() },
    giveUp: false,
    status: `🔁 ${what} - ny skanning ${after.toISOString().slice(0, 10)} (forsøk ${rescans} av ${MAX_RESCANS}).`,
  };
}

/** Venter forespørselen på et planlagt nytt forsøk? Gir ventemeldingen, ellers undefined. */
export function rescanWait(req, now = new Date()) {
  if (!req.rescanAfter || Date.parse(req.rescanAfter) <= now.getTime()) return undefined;
  return `🔁 Ny skanning ${req.rescanAfter.slice(0, 10)} (forsøk ${req.rescans ?? 0} av ${MAX_RESCANS}).`;
}
