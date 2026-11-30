import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_RESCANS,
  readRequest,
  rescanWait,
  scheduleRescan,
  writeRequest,
  // @ts-expect-error - JS-modul uten typer (skriptene kjøres med ren node i CI)
} from "../scripts/rescan.mjs";

const now = new Date("2026-11-30T08:00:00Z");
const day = 24 * 3600_000;

describe("ny skanning", () => {
  it("planlegger nye forsøk med økende avstand: 1, 2, 3, 3 døgn", () => {
    let req: Record<string, unknown> = { number: "1", env: "at22" };
    const gaps = [];
    for (let i = 0; i < 4; i++) {
      const plan = scheduleRescan(req, "ikke-aktiv", now);
      assert.equal(plan.giveUp, false);
      gaps.push((Date.parse(plan.req.rescanAfter) - now.getTime()) / day);
      req = plan.req;
    }
    assert.deepEqual(gaps, [1, 2, 3, 3]);
    assert.equal(req.rescans, 4);
  });

  it("gir opp synlig etter maks antall forsøk", () => {
    const plan = scheduleRescan({ rescans: MAX_RESCANS, rescanAfter: "x" }, "feil", now);
    assert.equal(plan.giveUp, true);
    assert.equal(plan.req.rescanAfter, undefined);
    assert.equal(plan.req.gaveUp, "feil");
    assert.match(plan.status, /^⚠️ Økten feilet etter \d+ nye forsøk - må følges opp manuelt/);
  });

  it("venter til det planlagte tidspunktet", () => {
    assert.match(rescanWait({ rescans: 1, rescanAfter: "2026-12-01T08:00:00Z" }, now), /^🔁 Ny skanning 2026-12-01/);
    assert.equal(rescanWait({ rescans: 1, rescanAfter: "2026-11-29T08:00:00Z" }, now), undefined);
    assert.equal(rescanWait({}, now), undefined);
  });

  it("leser og skriver forespørselen i issueteksten uten å røre resten", () => {
    const body = '**Status:** x\n\ntekst\n\n<!-- snoken-key:k -->\n<!-- snoken:{"number":"1"} -->';
    assert.deepEqual(readRequest(body), { number: "1" });
    assert.equal(readRequest("ingen metadata"), undefined);
    const next = writeRequest(body, { number: "1", rescans: 1 });
    assert.deepEqual(readRequest(next), { number: "1", rescans: 1 });
    assert.ok(next.startsWith("**Status:** x\n\ntekst\n\n<!-- snoken-key:k -->"));
  });
});
