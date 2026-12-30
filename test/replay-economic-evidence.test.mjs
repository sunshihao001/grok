import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const replay = path.join(root, 'scripts/replay-economic-evidence.mjs');
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SYSTEM = '11111111111111111111111111111111';

function tx(sig, slot, blockTime) {
  return {
    slot,
    blockTime,
    meta: {
      err: null,
      fee: 5000,
      preTokenBalances: [],
      postTokenBalances: [],
      innerInstructions: [],
      preBalances: [1_000_000_000],
      postBalances: [1_000_000_000],
    },
    transaction: {
      signatures: [sig],
      message: {
        accountKeys: [{ pubkey: 'OWNER_A' }, { pubkey: TOKEN }, { pubkey: SYSTEM }],
        instructions: [
          {
            programId: SYSTEM,
            program: 'system',
            parsed: { type: 'transfer', info: { source: 'OWNER_A', destination: 'OWNER_B', lamports: 1 } },
          },
        ],
      },
    },
  };
}

test('offline replay accepts full JSON-RPC envelopes for transaction and block archives', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blix-replay-'));
  const dbPath = path.join(dir, 'evidence.sqlite');
  const inputPath = path.join(dir, 'transaction.json');
  const blockPath = path.join(dir, 'block.json');

  try {
    new DatabaseSync(dbPath).close();
    const first = tx('archive-tx-1', 700, 2000);
    const second = tx('archive-tx-2', 700, 2001);

    fs.writeFileSync(inputPath, JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: first,
    }));
    fs.writeFileSync(blockPath, JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      result: { slot: 700, blockTime: 2001, transactions: [
        { transaction: { signatures: ['archive-tx-1'] } },
        { transaction: { signatures: ['archive-tx-2'] } },
      ] },
    }));

    const run = spawnSync(process.execPath, [replay, '--db', dbPath, '--input', inputPath, '--block', blockPath], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout);
    assert.equal(out.inputCount, 1);
    assert.equal(out.stored, 1);
    assert.equal(out.blockOrder.slot, 700);
    assert.equal(out.blockOrder.indexedTransactions, 2);
    assert.equal(out.blockOrder.matched, 1);

    const db = new DatabaseSync(dbPath);
    const row = db.prepare('SELECT slot, block_tx_index, capture_source FROM econ_transactions WHERE sig=?').get('archive-tx-1');
    assert.deepEqual(Object.fromEntries(Object.entries(row)), { slot: 700, block_tx_index: 0, capture_source: 'OFFLINE_ARCHIVE' });
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
