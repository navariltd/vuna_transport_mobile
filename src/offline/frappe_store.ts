import type { SQLiteDatabase } from 'expo-sqlite';

/** Business columns use Frappe names. Device ownership and sync state stay local. */
export const FRAPPE_STORE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS frappe_documents (
    scope TEXT NOT NULL,
    doctype TEXT NOT NULL,
    name TEXT NOT NULL,
    docstatus INTEGER,
    modified TEXT,
    parent TEXT,
    parenttype TEXT,
    parentfield TEXT,
    idx INTEGER,
    company TEXT,
    delivery_trip TEXT,
    delivery_stop TEXT,
    transport_trip_task TEXT,
    item_code TEXT,
    uom TEXT,
    qty REAL,
    status TEXT,
    delivery_note TEXT,
    return_request TEXT,
    delivery_note_item TEXT,
    source_row TEXT,
    ordered_qty REAL,
    delivered_qty REAL,
    rejected_qty REAL,
    goods_location TEXT,
    document_json TEXT NOT NULL,
    PRIMARY KEY (scope, doctype, name)
  );
  CREATE INDEX IF NOT EXISTS frappe_documents_children
    ON frappe_documents (scope, parenttype, parent, parentfield, idx);
  CREATE INDEX IF NOT EXISTS frappe_documents_trip
    ON frappe_documents (scope, doctype, delivery_trip, delivery_stop);
  CREATE TABLE IF NOT EXISTS offline_document_sync (
    scope TEXT NOT NULL,
    doctype TEXT NOT NULL,
    name TEXT NOT NULL,
    source_modified TEXT,
    cached_at TEXT NOT NULL,
    is_local INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (scope, doctype, name),
    FOREIGN KEY (scope, doctype, name)
      REFERENCES frappe_documents (scope, doctype, name) ON DELETE CASCADE
  );
`;

type RecordValue = Record<string, unknown>;
type Document = RecordValue & { doctype: string; name: string };
type Snapshot = { document: Document; children?: { doctype: string; field: string; rows: RecordValue[] }[] };
const object = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const rows = (value: unknown): RecordValue[] => Array.isArray(value) ? value.map(object) : [];

function pick(value: RecordValue, keys: string[]) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => keys.includes(key) || key.startsWith('vuna_')));
}

function snapshot(doctype: string, value: RecordValue, fields: string[]): Snapshot | null {
  if (typeof value.name !== 'string' || !value.name) return null;
  return { document: { ...pick(value, ['modified', 'docstatus', ...fields]), doctype, name: value.name } };
}

/** Convert mobile read models once at the boundary; never rename source row IDs. */
export function frappeSnapshots(namespace: string, value: unknown): Snapshot[] {
  const result: Snapshot[] = [];
  const add = (entry: Snapshot | null) => { if (entry) result.push(entry); return entry; };
  const trip = (value: RecordValue) => {
    const entry = add(snapshot('Delivery Trip', value, ['company', 'vehicle', 'driver', 'departure_time', 'total_distance', 'uom']));
    if (!entry) return;
    entry.document.status = value.erpnext_status ?? value.status;
    entry.document.vuna_actual_start = value.vuna_actual_start ?? value.actual_start;
    entry.document.vuna_actual_completion = value.vuna_actual_completion ?? value.actual_completion;
    if (!Array.isArray(value.stops)) return;
    entry.children = [{ doctype: 'Delivery Stop', field: 'delivery_stops', rows: rows(value.stops).map((stop) => ({
      ...pick(stop, ['name', 'modified', 'idx', 'customer', 'address', 'contact', 'delivery_note', 'visited', 'estimated_arrival', 'lat', 'lng']),
      vuna_delivery_status: stop.delivery_status,
    })) }];
    for (const stop of rows(value.stops)) {
      for (const task of rows(stop.tasks)) {
        const taskEntry = add(snapshot('Transport Trip Task', task, ['status', 'task_type', 'address', 'sequence', 'transport_load', 'transport_demand', 'delivery_note', 'return_request', 'dispatch_stock_entry', 'shipment_diversion']));
        if (taskEntry) Object.assign(taskEntry.document, { delivery_trip: value.name, delivery_stop: stop.name });
      }
    }
  };
  const proof = (value: RecordValue) => {
    const entry = add(snapshot('Proof of Delivery', value, ['status', 'proof_type', 'transport_trip_task', 'return_request', 'goods_location', 'delivery_trip', 'delivery_stop', 'delivery_note', 'customer', 'delivery_address', 'delivery_datetime', 'received_by', 'receiver_phone', 'remarks', 'notes', 'signature', 'delivery_photo']));
    if (entry && Array.isArray(value.items)) entry.children = [{ doctype: 'Proof of Delivery Item', field: 'items', rows: rows(value.items) }];
    if (entry && Array.isArray(value.evidence)) (entry.children ||= []).push({ doctype: 'Transport Evidence', field: 'evidence', rows: rows(value.evidence) });
  };
  const note = (value: RecordValue) => {
    const entry = add(snapshot('Delivery Note', value, ['customer', 'customer_name', 'posting_date', 'posting_time', 'status', 'currency', 'grand_total']));
    if (entry && Array.isArray(value.items)) entry.children = [{ doctype: 'Delivery Note Item', field: 'items', rows: rows(value.items) }];
  };
  const data = object(value);
  if (namespace === 'delivery-trip') trip(object(data.trip));
  if (namespace === 'proof-of-delivery') proof(data);
  if (namespace === 'transport-proof' && data.name) proof({ ...data, proof_type: data.task_type, transport_trip_task: data.task, items: rows(data.items).map((row) => ({ ...row, ordered_qty: row.planned_qty, delivered_qty: row.qty })) });
  if (namespace === 'delivery-note') { note(object(data.delivery_note)); if (data.proof_of_delivery) proof(object(data.proof_of_delivery)); }
  if (namespace === 'offline-manifest') {
    for (const value of rows(object(data.assigned).trips)) trip(value);
    for (const details of rows(data.delivery_notes)) note(object(details.delivery_note));
  }
  return result;
}

const nullable = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? value : null;

export async function storeFrappeSnapshots(database: Pick<SQLiteDatabase, 'runAsync'>, scope: string, namespace: string, value: unknown, cachedAt: string) {
  async function save(document: Document) {
    const fields = ['docstatus', 'modified', 'parent', 'parenttype', 'parentfield', 'idx', 'company', 'delivery_trip', 'delivery_stop', 'transport_trip_task', 'item_code', 'uom', 'qty', 'status', 'delivery_note', 'return_request', 'delivery_note_item', 'source_row', 'ordered_qty', 'delivered_qty', 'rejected_qty', 'goods_location'];
    await database.runAsync(
      `INSERT INTO frappe_documents
        (scope, doctype, name, docstatus, modified, parent, parenttype, parentfield, idx, company,
         delivery_trip, delivery_stop, transport_trip_task, item_code, uom, qty, status,
         delivery_note, return_request, delivery_note_item, source_row, ordered_qty, delivered_qty, rejected_qty, goods_location, document_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope, doctype, name) DO UPDATE SET
         docstatus=excluded.docstatus, modified=excluded.modified, parent=excluded.parent,
         parenttype=excluded.parenttype, parentfield=excluded.parentfield, idx=excluded.idx,
         company=excluded.company, delivery_trip=excluded.delivery_trip, delivery_stop=excluded.delivery_stop,
         transport_trip_task=excluded.transport_trip_task, item_code=excluded.item_code,
         uom=excluded.uom, qty=excluded.qty, status=excluded.status, delivery_note=excluded.delivery_note,
         return_request=excluded.return_request, delivery_note_item=excluded.delivery_note_item,
         source_row=excluded.source_row, ordered_qty=excluded.ordered_qty, delivered_qty=excluded.delivered_qty,
         rejected_qty=excluded.rejected_qty, goods_location=excluded.goods_location, document_json=excluded.document_json`,
      scope, document.doctype, document.name, ...fields.map((field) => nullable(document[field])), JSON.stringify(document),
    );
    await database.runAsync(
      `INSERT INTO offline_document_sync (scope, doctype, name, source_modified, cached_at, is_local)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope, doctype, name) DO UPDATE SET
       source_modified=excluded.source_modified, cached_at=excluded.cached_at, is_local=excluded.is_local`,
      scope, document.doctype, document.name, nullable(document.modified), cachedAt, /^(offline-|local:)/.test(document.name) ? 1 : 0,
    );
  }
  for (const { document, children } of frappeSnapshots(namespace, value)) {
    await save(document);
    for (const child of children || []) {
      await database.runAsync('DELETE FROM offline_document_sync WHERE scope=? AND doctype=? AND name IN (SELECT name FROM frappe_documents WHERE scope=? AND doctype=? AND parent=? AND parenttype=? AND parentfield=?)', scope, child.doctype, scope, child.doctype, document.name, document.doctype, child.field);
      await database.runAsync('DELETE FROM frappe_documents WHERE scope=? AND doctype=? AND parent=? AND parenttype=? AND parentfield=?', scope, child.doctype, document.name, document.doctype, child.field);
      for (const [index, row] of child.rows.entries()) {
        const local = /^(offline-|local:)/.test(document.name);
        await save({ ...row, doctype: child.doctype, name: !local && typeof row.name === 'string' && row.name ? row.name : `local:${child.doctype}:${document.name}:${index + 1}`, parent: document.name, parenttype: document.doctype, parentfield: child.field, idx: index + 1 });
      }
    }
  }
}

export async function loadFrappeDocument(database: Pick<SQLiteDatabase, 'getFirstAsync' | 'getAllAsync'>, scope: string, doctype: string, name: string) {
  const row = await database.getFirstAsync<{ document_json: string }>('SELECT document_json FROM frappe_documents WHERE scope=? AND doctype=? AND name=?', scope, doctype, name);
  if (!row) return null;
  const document = JSON.parse(row.document_json) as Document;
  const children = await database.getAllAsync<{ parentfield: string; document_json: string }>('SELECT parentfield, document_json FROM frappe_documents WHERE scope=? AND parenttype=? AND parent=? ORDER BY idx', scope, doctype, name);
  for (const child of children) {
    const items = (document[child.parentfield] ||= []) as unknown[];
    items.push(JSON.parse(child.document_json));
  }
  return document;
}

export async function loadStoredCustomerProof(database: Pick<SQLiteDatabase, 'getFirstAsync' | 'getAllAsync'>, scope: string, trip: string, stop: string) {
  const row = await database.getFirstAsync<{ name: string }>(
    `SELECT d.name FROM frappe_documents d JOIN offline_document_sync s
     ON s.scope=d.scope AND s.doctype=d.doctype AND s.name=d.name
     WHERE d.scope=? AND d.doctype='Proof of Delivery' AND d.delivery_trip=? AND d.delivery_stop=?
       AND d.transport_trip_task IS NULL AND d.docstatus != 2
     ORDER BY s.cached_at DESC, s.is_local ASC LIMIT 1`, scope, trip, stop,
  );
  return row ? loadFrappeDocument(database, scope, 'Proof of Delivery', row.name) : null;
}
