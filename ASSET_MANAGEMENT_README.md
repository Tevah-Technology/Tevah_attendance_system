# TEVAH Asset Management — backend foundation

Integrated full source based on `zkteco-f28(20261202-105315).zip` (Node/CommonJS, Express, Mongoose). Private environment files, dependency folders and database dumps are excluded; existing attendance source is retained. Do not install in production before local integration tests.

## Install on the Mac (backend root)

This full source ZIP already includes the integration. Do not run the installer again. Preserve your existing local .env and Git history. Create a separate feature branch and copy the integrated source into your existing working tree after reviewing differences. Use npm ci if dependencies need installation. Run:

```sh
npm run check
node --test tests/*.test.js
```

Confirm MONGODB_URI points to zktecho_attendance_test and preserve local device and notification isolation. Do not deploy to production until integration tests pass.

## Access control

The router is mounted after the existing `authenticate` middleware. SUPER_ADMIN can manage inventory. For other management roles, explicitly grant `assets.view` plus the appropriate write permissions using the existing role editor. Management endpoints additionally require company-wide (`ALL`) data scope; scoped department managers are denied rather than exposed to other departments. Existing linked employee accounts receive `self.assets.view` and can read only their own currently assigned assets via `/api/me/assets`. The asset module intentionally does not automatically grant management permissions to existing ADMIN or MANAGER roles. Built-in purchase price, vendor, invoice number, and full history are hidden from management responses without `assets.finance.view`; finance writes require `assets.finance.edit`. Custom fields, notes, product templates, and descriptions are general inventory information visible to authorized company-wide viewers; do not put secrets or confidential financial information in them. The self endpoint returns a restricted summary and does not return purchase prices or history.

## API reference

Base: `http://localhost:3000/api`. Authenticate with the existing Bearer token. All success responses have `{ "success": true, "data": ... }`; validation errors have `{ "success": false, "message": ... }`. Paths below are relative to `/api`.

| Method | Path | Purpose |
|---|---|---|
| GET | /assets/categories | List categories |
| POST | /assets/categories | Create category, e.g. `{ "name":"Monitor", "prefix":"MON" }` |
| PATCH | /assets/categories/:id | Rename or archive category (`active: false`); prefix is immutable |
| GET | /assets/categories/:id/fields | Applicable active field definitions; `?includeArchived=true` includes archived definitions still in scope |
| POST | /assets/fields | Create reusable custom field |
| GET | /assets/fields | List all definitions for settings (including archived) |
| PATCH | /assets/fields/:id | Rename, edit description, required, defaultValue, global/categoryIds, active; `addOptions` appends dropdown choices |
| GET | /assets/templates?categoryId=... | List saved product templates |
| POST | /assets/templates | Create template |
| PATCH | /assets/templates/:id | Edit or archive template |
| GET | /assets | Paginated inventory, optional categoryId, employeeId, status, page, limit |
| GET | /assets/dashboard | Counts by status; purchase value in paise with finance permission |
| POST | /assets | Register one asset, with unique generated asset ID |
| GET | /assets/:id | Asset details |
| PATCH | /assets/:id | Edit core details and merge custom field values |
| POST | /assets/:id/local-fields | Add a field for only this asset (definition + optional `value`) |
| POST | /assets/:id/assign | Assign or transfer to an active employee (`employeeId`, optional `notes`) |
| POST | /assets/:id/return | Return asset (`condition`, optional `notes`) |
| POST | /assets/:id/status | AVAILABLE, MAINTENANCE, MISSING or RETIRED (`status`, required `reason`); return assigned items first |
| POST | /assets/:id/service | Record service (`serviceDate`, `description`, optional `nextServiceDate`, `provider`, `cost`, `invoice`) |
| GET | /me/assets | Restricted own-equipment summary |

`:id` is the Mongo document `_id`, not the generated asset tag. Custom field values are keyed by the stable UUID `definition.key`, not by the editable label or Mongo `_id`. Store returned identifiers in the frontend. Dates use YYYY-MM-DD. Monetary input uses INR rupees as a JSON number (at most two decimals); built-in output fields ending in `Paise` are integers. Custom currency fields store rupee values. Serial numbers are optional. Each physical item is registered separately (including cables); stock quantities are derived by counting individual items. No destructive deletion endpoints are provided.

### Example: reusable monitor fields

1. POST `/assets/categories` with `{ "name":"Monitor", "prefix":"MON" }`. Save the returned `_id` as `CATEGORY_ID`.
2. POST `/assets/fields` with:

```json
{"name":"HDMI ports","type":"number","categoryIds":["CATEGORY_ID"],"required":false}
```

Save the response `data.definition.key` as `FIELD_KEY`. The same field appears for every new monitor via GET `/assets/categories/CATEGORY_ID/fields`. Use `global:true` for all categories, including categories created later; use multiple category IDs for selected categories. To add a one-off field, register the asset first and then POST to its `/local-fields` endpoint. Supported field types: text, textarea, number, boolean, date, select, multiselect, currency, url. Optional `defaultValue` is validated. Mandatory fields apply to new registrations; historical records are not retroactively invalidated. Archived definitions preserve recorded values; settings retains the definitions even if moved out of category scope. Dropdown options are append-only to preserve history.

3. POST `/assets` with:

```json
{"categoryId":"CATEGORY_ID","name":"LG Monitor","brand":"LG","model":"24MP400","serialNumber":"EXAMPLE-001","purchasePrice":12500,"condition":"GOOD","customValues":{"FIELD_KEY":2}}
```

Replace placeholders with actual IDs. A generated tag such as `TEV-MON-00001` is returned. Next monitor: fetch the fields again and enter its own HDMI port count. The prior value is not copied unless a default or template is selected.

4. For cable dropdown choices, create a `select` field with `options:["HDMI to HDMI","USB-C to HDMI"]` scoped to the Cable category. To persist a new option, PATCH `/assets/fields/FIELD_DOCUMENT_ID` with `{ "addOptions":["Mini HDMI to HDMI"] }`.
5. POST `/assets/templates` with `{ "categoryId":"CATEGORY_ID", "name":"LG 24-inch monitor", "brand":"LG", "model":"24MP400", "customValues":{"FIELD_KEY":2} }`. Select its `_id` as `templateId` on subsequent asset registrations; override specifications as needed. Serial number, price, condition and assignment remain independent.
6. POST `/assets/ASSET_DOCUMENT_ID/assign` with `{ "employeeId":"EMP002" }`. Use test records only. Transfer by assigning a different active employee. The embedded history records the previous and new assignee; Mongoose optimistic concurrency rejects stale concurrent writes. Return through `/return`.

## Database collections

`assetcategories`, `assetfields`, `assettemplates`, `assets`, `assetcounters`. Asset ID counters are atomic; unique indexes must be present before accepting production traffic. Assignments and maintenance history are embedded in each asset, and asset changes use the existing audit helper. MongoDB has a per-document size limit; long-lived high-volume histories may need separate event collections later. Settings changes are not yet fully audited. Current assignment checks active employees; employee offboarding does not yet enforce asset return.

## Testing and known limits

The integrated source passed npm run check and all 125 automated tests, including six field-validation tests. The package has not been connected to your MongoDB or deployed; authenticated HTTP, index creation, permissions, concurrency, finance redaction, and live database regression tests must be verified locally. Before production, exercise category persistence, reusable field scope, dropdown persistence, template copying, assign/transfer/return, employee isolation, maintenance, and role permission revocation. Restart local app and repeat the field read to confirm persistence. Verify unique indexes and keep backup of the DB.

This is the core backend, not the full proposed enterprise module. Not included yet: Flutter UI, file/photo uploads, nested subcategories, stock-lot quantities, Excel/PDF/QR printing, automated reminders, vendor directory, depreciation, employee requests and approvals, category field ordering, custom condition/status dictionaries, and offboarding workflow. These can be added after testing this foundation. No live attendance or deployment changes are performed by the installer.
