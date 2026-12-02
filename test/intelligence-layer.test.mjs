import test from "node:test";
import assert from "node:assert/strict";
import { listCapabilities, runCapability } from "../server/intelligence/index.mjs";
import { makeLocalBlixReader } from "../server/intelligence/local-reader.mjs";

const mint = "EYqygbhZjP7EbM4fSn8devctnksAvPAD1Bt57XBFpump";

test("two allowlisted capabilities are visible; no implicit execution", async () => {
  assert.deepEqual(listCapabilities().map((x) => x.id), ["mint-facts", "mint-economic-evidence"]);
  await assert.rejects(() => runCapability("../server/accounts.js", { mint }), /Unknown or unauthorized/);
});

test("Mint and Holder facts preserve provenance, partial coverage and source tags", async () => {
  const called = [];
  const read = async (path) => {
    called.push(path);
    return path.includes("/token/") ?
      { ok: true, status: 200, data: { token: { mint, symbol: "EX", name: "Example", creator: "candidate", fresh: { source: "blix-feed", ageMs: 300 } } } } :
      { ok: true, status: 200, data: { holders: 10, top10: 45.2, partial: true, top: [{ wallet: "address1", pct: 12, tag: "bundle" }] } };
  };
  assert.equal(called.length, 0);
  const result = await runCapability("mint-facts", { mint, read, now: () => Date.parse("2026-11-06T00:00:00Z") });
  assert.equal(called.length, 2);
  assert.equal(result.status, "OBSERVED_UNVERIFIED");
  assert.equal(result.facts.holderLedger.sourceCoverage, "PARTIAL_OR_UNKNOWN");
  assert.equal(result.facts.holderLedger.top[0].sourceTag, "bundle");
  assert.equal(result.facts.holderLedger.top[0].observedAddress, "address1");
  assert.match(result.unknowns.join(" "), /controller/);
  assert.equal(result.observedAt, "2026-11-06T00:00:00.000Z");
});

test("unavailable ledger is not silently called complete", async () => {
  const read = async (p) => p.includes("/token/") ?
    { ok: true, status: 200, data: { token: { mint } } } :
    { ok: false, status: 404, error: "not tracked" };
  const result = await runCapability("mint-facts", { mint, read });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.facts.holderLedger, null);
  assert.equal(result.sources[1].httpStatus, 404);
});

test("mismatching source Mint is reported, never accepted", async () => {
  const read = async () => ({ ok: true, status: 200, data: { token: { mint: "wrong" } } });
  const result = await runCapability("mint-facts", { mint, read });
  assert.equal(result.status, "SOURCE_MISMATCH");
  assert.equal(result.facts.token, null);
});

test("local API reader only issues fixed GET routes on loopback", async () => {
  const calls = [];
  const read = makeLocalBlixReader({ port: 4420, transport: async (url, options) => {
    calls.push({ url, method: options.method });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  } });
  await assert.rejects(() => read("/api/account/buy"), /not an approved/);
  await assert.rejects(() => read("https://evil.test/api/token/" + mint), /not an approved/);
  await read("/api/token/" + mint);
  assert.deepEqual(calls, [{ url: "http://127.0.0.1:4420/api/token/" + mint, method: "GET" }]);
});

test("HTTP 200 with malformed source data is not considered a completed observation", async () => {
  const result = await runCapability("mint-facts", { mint, read: async () => ({ ok: true, status: 200, data: { error: "upstream partial" } }) });
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(result.facts.token, null);
  assert.equal(result.facts.holderLedger, null);
});


test("explicit holder Mint mismatch is quarantined", async () => {
  const result = await runCapability("mint-facts", { mint, read: async p =>
    p.includes("/token/") ? {ok:true,status:200,data:{token:{mint}}} : {ok:true,status:200,data:{mint:"wrong",holders:2,top:[]}}
  });
  assert.equal(result.status,"SOURCE_MISMATCH");
  assert.equal(result.facts.holderLedger,null);
});

test("holder denominator and response identity remain source-qualified", async () => {
  const read = async p => p.includes("/token/")
    ? {ok:true,status:200,data:{token:{mint}}}
    : {ok:true,status:200,data:{mint,holders:2,top10:3,partial:false,supplyBasis:{tokens:1e9,source:"DEFAULT_1B_ASSUMPTION"},top:[null,{wallet:"address1",pct:3}]}};
  const result=await runCapability("mint-facts",{mint,read});
  assert.equal(result.facts.holderLedger.mintBinding,"SOURCE_REPORTED_MATCH");
  assert.equal(result.facts.holderLedger.supplyBasis.source,"DEFAULT_1B_ASSUMPTION");
  assert.equal(result.facts.holderLedger.top.length,1);
  assert.match(result.unknowns.join(" "),/assumed one-billion/);
  assert.match(result.unknowns.join(" "),/Malformed holder rows/);
});

test("legacy holder response keeps zero but does not invent identity or denominator", async () => {
  const result=await runCapability("mint-facts",{mint,read:async p =>
    p.includes("/token/") ? {ok:true,status:200,data:{token:{mint}}} : {ok:true,status:200,data:{holders:0,top10:0,top:[]}}
  });
  assert.equal(result.facts.holderLedger.mintBinding,"REQUEST_PATH_ONLY");
  assert.equal(result.facts.holderLedger.supplyBasis,null);
  assert.equal(result.facts.holderLedger.top10Pct,0);
});

test("Solana RPC supply provenance is preserved without claiming an atomic holder snapshot", async () => {
  const result = await runCapability("mint-facts", { mint, read: async p =>
    p.includes("/token/") ? { ok: true, status: 200, data: { token: { mint } } } :
      { ok: true, status: 200, data: {
        mint, holders: 2, top10: 42.5, partial: false,
        supplyBasis: { tokens: 500000000, source: "SOLANA_RPC_REPORTED", slot: 123456789, commitment: "processed" },
        top: [{ wallet: "address1", pct: 42.5 }]
      }}
  });
  assert.equal(result.facts.holderLedger.supplyBasis.source, "SOLANA_RPC_REPORTED");
  assert.equal(result.facts.holderLedger.supplyBasis.tokens, 500000000);
  assert.equal(result.facts.holderLedger.supplyBasis.slot, 123456789);
  assert.equal(result.facts.holderLedger.supplyBasis.commitment, "processed");
  assert.match(result.unknowns.join(" "), /not claimed to be atomically co-slotted/);
});


test("Mint facts explicitly separate current holder balance from inventory cost basis and PnL", async () => {
  const result = await runCapability("mint-facts", { mint, read: async p =>
    p.includes("/token/") ? { ok: true, status: 200, data: { token: { mint } } } :
      { ok: true, status: 200, data: { mint, holders: 1, top10: 10, partial: false, supplyBasis: { tokens: 1e9, source: "DEFAULT_1B_ASSUMPTION" }, top: [{ wallet: "address1", pct: 10 }] } }
  });
  assert.match(result.unknowns.join(" "), /not an inventory cost basis or realized\/unrealized PnL/);
});
