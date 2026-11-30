import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentResult } from "../src/agent/loop.js";
import { hasAccessTest, needsRescan, newFindings, renderReport, runStatus } from "../src/report/render.js";

const result = {
  checks: [
    {
      criterion: "Tom side har ikke next",
      coverage: "",
      source: "utledet",
      result: "bestått",
      expected: "",
      actual: "",
      calls: [1],
    },
    {
      criterion: "PUT trimmer",
      coverage: "",
      source: "issue",
      result: "ikke testet",
      expected: "",
      actual: "",
      calls: [],
    },
  ],
  findings: [
    { title: "500 ved mellomrom", severity: "middels", criterion: "#4732", expected: "201", actual: "500", calls: [1] },
  ],
  httpLog: [
    {
      id: 1,
      user: "bruker-A",
      auth: "<token>",
      api: "platform",
      method: "POST",
      path: "/r",
      url: "https://platform.at22.altinn.cloud/r",
      requestHeaders: { "content-type": "application/json" },
      requestBody: '{"a":1}',
      status: 500,
      responseExcerpt: "boom",
      why: "",
      ms: 1,
    },
  ],
  costUsd: 0.07,
} as unknown as AgentResult;

describe("rapport", () => {
  it("er en kort punktliste med reproduksjon og bunnlinje", () => {
    const md = renderReport(result, {
      env: "at22",
      model: "claude-sonnet-5-5",
      title: "PR #1 🟢",
      runUrl: "https://run",
    });
    assert.match(md, /^### 🕵️ PR #1 🟢 · at22/);
    assert.match(md, /- ✅ Tom side har ikke next/);
    assert.match(md, /- ⚪ Ikke testet: PUT trimmer – /);
    assert.match(md, /- 🐞 \*\*500 ved mellomrom\*\* \(\w+\)\n  - \*\*Forventet:\*\* .+\n  - \*\*Faktisk:\*\* /);
    assert.match(md, /curl -i -X POST 'https:\/\/platform\.at22\.altinn\.cloud\/r'/);
    assert.match(md, /claude-sonnet-5-5 · 1 kall · \$0\.07 · \[logg\]\(https:\/\/run\)/);
  });

  it("viser pid for katalogbrukere, ikke for egen konfig eller tjenesteeier", () => {
    const md = renderReport(result, {
      env: "at23",
      model: "m",
      testUsers: [
        {
          alias: "bruker-A",
          category: "tilgangspakker-person",
          pid: "01017012345",
          userId: "201",
          fromCatalog: true,
          context: {},
        },
        { alias: "bruker-B", category: "egen (miljøkonfig)", pid: "02027012345", context: {} },
        { alias: "bruker-C", category: "tjenesteeier ttd", context: {} },
      ],
    });
    assert.match(md, /\*\*Testdata:\*\* bruker-A \(tilgangspakker-person\): pid 01017012345 · userId 201\n/);
    assert.doesNotMatch(md, /02027012345|bruker-C/);
  });
});

describe("statuslinje", () => {
  type Result = "bestått" | "feilet" | "ikke testet" | "ikke aktiv";
  const check = (result: Result, kind: "krav" | "uautorisert" = "krav") => ({
    criterion: "k",
    kind,
    coverage: "",
    source: "utledet",
    result,
    expected: "",
    actual: "",
    calls: [] as number[],
  });
  const access = check("bestått", "uautorisert");

  it("skiller testet, delvis testet og ikke testet", () => {
    assert.equal(runStatus([check("bestått"), check("feilet"), access]), "✅ Testet");
    assert.equal(runStatus([check("bestått"), check("ikke testet"), access]), "🟡 Delvis testet (2 av 3 krav)");
    assert.equal(runStatus([check("ikke testet")]), "⚪ Ikke testet");
    assert.equal(runStatus([]), "⚪ Ikke testet");
  });

  it("er aldri ferdig testet uten tilgangstest med en bruker som ikke skal ha tilgang", () => {
    assert.equal(runStatus([check("bestått")]), "🟡 Delvis testet (1 av 2 krav – mangler tilgangstest)");
    assert.equal(
      runStatus([check("bestått"), check("ikke testet", "uautorisert")]),
      "🟡 Delvis testet (1 av 2 krav – mangler tilgangstest)",
    );
    assert.equal(hasAccessTest([access]), true);
    assert.equal(hasAccessTest([check("ikke testet", "uautorisert")]), false);
  });

  it("melder ny skanning når noe ikke er aktivt i miljøet ennå", () => {
    assert.equal(runStatus([check("ikke aktiv")]), "🔁 Ikke aktiv i miljøet ennå");
    assert.equal(
      runStatus([check("bestått"), check("ikke aktiv"), access]),
      "🟡 Delvis testet (2 av 3 krav – resten ikke aktiv ennå)",
    );
    assert.equal(needsRescan([check("bestått"), check("ikke aktiv")]), true);
    assert.equal(needsRescan([check("bestått"), check("ikke testet")]), false);
  });
});

describe("tilgangstest i rapporten", () => {
  const base = { ...result, findings: [] } as AgentResult;
  const meta = { env: "at22", model: "m" };

  it("står som ikke testet når den mangler, så den ikke glipper", () => {
    const md = renderReport(base, meta);
    assert.match(md, /- ⚪ Ikke testet: 🔒 Bruker uten tilgang avvises/);
  });

  it("markeres med lås, og ikke aktive krav vises for seg", () => {
    const checks = [
      { ...base.checks[0], kind: "uautorisert", criterion: "Privatperson ser ikke firmaets klienter" },
      { ...base.checks[1], result: "ikke aktiv", actual: "Ruten gir 404 (#1)" },
    ];
    const md = renderReport({ ...base, checks } as AgentResult, meta);
    assert.match(md, /- ✅ 🔒 Privatperson ser ikke firmaets klienter/);
    assert.match(md, /- 🔁 Ikke aktiv ennå: PUT trimmer – Ruten gir 404 \(#1\)/);
    assert.doesNotMatch(md, /Bruker uten tilgang avvises/);
  });
});

describe("kjente bugs", () => {
  it("lenker til kjent bug og teller bare nye funn", () => {
    const findings = [
      { title: "a", severity: "lav", criterion: "k", expected: "e", actual: "x", calls: [], knownIssue: 4663 },
      { title: "b", severity: "lav", criterion: "k", expected: "e", actual: "x", calls: [], knownIssue: null },
    ] as AgentResult["findings"];
    assert.equal(newFindings(findings), 1);
    const md = renderReport({ ...result, findings }, { env: "at22", model: "m" });
    assert.match(
      md,
      /\*\*Kjent bug:\*\* \[altinn-auth 4663\]\(https:\/\/redirect\.github\.com\/Altinn\/altinn-auth\/issues\/4663\)/,
    );
  });
});
