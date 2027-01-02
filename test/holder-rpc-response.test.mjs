import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRpcResponse } from '../server/holders.js';

test('holder RPC preserves JSON-RPC error code and kind', () => {
  assert.throws(
    () => parseRpcResponse(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } })),
    (err) => err.rpcKind === 'RPC_JSON_ERROR' && err.rpcCode === -32601 && /Method not found/.test(err.message)
  );
});

test('holder RPC does not turn Cloudbreak partial-index error into an empty result', () => {
  assert.throws(
    () => parseRpcResponse(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32010, message: 'Program is not indexed' } })),
    (err) => err.rpcKind === 'RPC_JSON_ERROR' && err.rpcCode === -32010
  );
});

test('holder RPC classifies incomplete or malformed response as UNKNOWN-worthy invalid response', () => {
  assert.throws(
    () => parseRpcResponse('{"jsonrpc":"2.0","id":1,"result":'),
    (err) => err.rpcKind === 'RPC_INVALID_RESPONSE' && err.httpStatus === 200
  );
});

test('holder RPC rejects a response without result instead of treating it as an empty book', () => {
  assert.throws(
    () => parseRpcResponse(JSON.stringify({ jsonrpc: '2.0', id: 1 })),
    (err) => err.rpcKind === 'RPC_INVALID_RESPONSE'
  );
});

test('holder RPC still returns a valid result unchanged', () => {
  const result = parseRpcResponse(JSON.stringify({ jsonrpc: '2.0', id: 1, result: [{ pubkey: 'x' }] }));
  assert.deepEqual(result, [{ pubkey: 'x' }]);
});
