const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load(filename) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', filename), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports });
  return exports;
}
const model = load('src/features/proof-of-delivery/form_model.ts');
const tasks = load('src/features/trips/task_model.ts');

test('shared rejection reason applies only to rejected rows and preserves evidence and input', () => {
  const draft = { mode: 'customer', rejectionReasons: ['Commercial', 'Damaged'], items: [
    { id: 'one', planned: 10, accepted: '0', reason: 'Damaged', reasonNotes: 'Seal broken', batch: 'B-1' },
    { id: 'two', planned: 10, accepted: '9' },
    { id: 'accepted', planned: 10, accepted: '10' },
  ] };
  const result = model.applySharedRejectionReason(draft, 'Commercial');
  assert.equal(result.items[0].reason, 'Commercial');
  assert.equal(result.items[0].reasonNotes, 'Seal broken');
  assert.equal(result.items[0].batch, 'B-1');
  assert.equal(result.items[1].reason, 'Commercial');
  assert.equal(result.items[2].reason, undefined);
  assert.equal(draft.items[0].reason, 'Damaged');
  assert.equal(model.applySharedRejectionReason(draft, 'Unknown'), draft);
  assert.equal(model.applySharedRejectionReason({ ...draft, mode: 'pickup' }, 'Commercial').items[1].reason, undefined);
});

test('shared reasons and item overrides survive customer submission with original row identity', () => {
  const pod = { customer: 'Customer', delivery_note: 'DN-1', rejection_reasons: ['Commercial', 'Damaged'], items: [
    { name: 'DN-I-1', item_code: 'MILK', uom: 'Carton', ordered_qty: 10, delivered_qty: 0 },
    { name: 'DN-I-2', item_code: 'MILK', uom: 'Carton', ordered_qty: 5, delivered_qty: 2 },
  ] };
  const draft = model.applySharedRejectionReason(model.customerForm(pod), 'Commercial');
  draft.items[1].reason = 'Damaged';
  draft.receivedBy = 'Receiver';
  draft.goodsLocation = 'Still With Vehicle';
  assert.equal(Object.keys(model.validatePODForm(draft)).length, 0);
  const result = model.applyCustomerForm(pod, draft);
  assert.equal(result.items[0].name, 'DN-I-1');
  assert.equal(result.items[0].rejection_reason, 'Commercial');
  assert.equal(result.items[0].rejected_qty, 10);
  assert.equal(result.items[1].rejection_reason, 'Damaged');
  assert.equal(result.items[1].rejected_qty, 3);
});

test('depot shared reasons exclude missing goods and preserve custody in the posted rows', () => {
  const proof = { task_type: 'Depot Delivery', rejection_reasons: ['Damaged'], items: [
    { source_row: 'SEI-1', item_code: 'MILK', planned_qty: 10, qty: 5, rejected_qty: 2, rejected_goods_handling: 'All remain on vehicle', uom: 'Pcs' },
    { source_row: 'SEI-2', item_code: 'MILK', planned_qty: 10, qty: 5, rejected_qty: 0, uom: 'Pcs' },
  ] };
  const draft = model.applySharedRejectionReason(model.transportForm(proof, 'Depot'), 'Damaged');
  draft.receivedBy = 'Receiver';
  draft.remarks = 'Missing goods recorded';
  const result = model.transportPayload(proof, draft, 'REQ-1');
  assert.equal(result.items[0].source_row, 'SEI-1');
  assert.equal(result.items[0].rejection_reason, 'Damaged');
  assert.equal(result.items[0].rejected_qty, 2);
  assert.equal(result.items[0].depot_received_rejected_qty, 0);
  assert.equal(result.items[0].rejected_goods_handling, 'All remain on vehicle');
  assert.equal(result.items[1].rejection_reason, undefined);
  assert.equal(result.items[1].rejected_qty, 0);
  assert.equal(Object.keys(model.validatePODForm(draft)).length, 0);
});

test('multi-source returns distinguish identical products without changing source row submission', () => {
  const original = { task_type: 'Return Pickup', return_request: 'RR-1', items: [
    { source_row: 'RRI-1', source_document: 'DN-1', item_code: 'MILK', planned_qty: 1, qty: 1, uom: 'Pcs' },
    { source_row: 'RRI-2', source_document: 'DN-2', item_code: 'MILK', planned_qty: 1, qty: 1, uom: 'Pcs' },
  ] };
  const draft = model.transportForm(original, 'Customer');
  assert.equal(draft.items[0].sourceDocument, 'DN-1');
  assert.equal(draft.items[1].sourceDocument, 'DN-2');
  const payload = model.transportPayload(original, draft, 'multi-source');
  assert.equal(payload.items[0].source_row, 'RRI-1');
  assert.equal(payload.items[1].source_row, 'RRI-2');
  assert.equal(payload.items[0].source_document, undefined);
});
function proof(type = 'Supplier Pickup') {
  return { task_type: type, capture_identity: type === 'Supplier Pickup', reference_name: 'PO-1', items: [{ source_row: 'POI-1', item_code: 'PACK', planned_qty: 2, qty: 2, uom: 'Carton', has_batch_no: true }] };
}

test('supplier collections use the common pickup form and PO reference', () => {
  const draft = model.transportForm(proof(), 'Supplier');
  assert.equal(draft.mode, 'pickup');
  assert.equal(draft.reference, 'PO-1');
  assert.equal(draft.items[0].uom, 'Carton');
  assert.equal(draft.items[0].captureBatch, true);
  assert.equal(draft.items[0].captureSerials, false);
});
test('supplier collection tasks have a collection action rather than a depot-delivery label', () => {
  assert.equal(tasks.taskTitle({ task_type: 'Supplier Pickup' }), 'Supplier collection');
  assert.equal(tasks.taskActionLabel({ task_type: 'Supplier Pickup' }), 'Confirm collection');
});
test('collection quantity, batch and serial capture are sent without changing UOM or source row', () => {
  const original = proof();
  const draft = model.transportForm(original, 'Supplier');
  draft.items[0].accepted = '1';
  draft.items[0].batch = 'BATCH-1';
  draft.items[0].serials = 'SERIAL-1';
  draft.receivedBy = 'Supplier clerk';
  draft.remarks = 'Only one carton released';
  const payload = model.transportPayload(original, draft, 'request-one');
  assert.equal(payload.items[0].source_row, 'POI-1');
  assert.equal(payload.items[0].batch_no, 'BATCH-1');
  assert.equal(payload.items[0].serial_no, 'SERIAL-1');
  assert.equal(payload.items[0].delivered_qty, 1);
  assert.equal(payload.items[0].rejected_qty, 0);
  assert.equal(Object.keys(model.validatePODForm(draft)).length, 0);
});
test('partial collections keep remarks optional but still require a release person', () => {
  const draft = model.transportForm(proof(), 'Supplier');
  draft.items[0].accepted = '1';
  assert.equal(model.validatePODForm(draft).remarks, undefined);
  assert.ok(model.validatePODForm(draft).receivedBy);
});
test('return pickups keep authoritative batch identity rather than allowing it to be overwritten', () => {
  const original = proof('Return Pickup');
  original.items[0].batch_no = 'RETURN-BATCH';
  const draft = model.transportForm(original, 'Customer');
  draft.items[0].batch = 'OTHER';
  assert.equal(model.transportPayload(original, draft, 'request-two').items[0].batch_no, 'RETURN-BATCH');
  assert.equal(draft.mode, 'pickup');
});
