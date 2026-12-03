# TEVAH Asset Management V3 — backend

Based on the supplied zkteco-f28(20261202-105752).zip source (the sanitized prior full backend matched its included source files). The attendance, F28, employee, role catalog and midnight reset source files are unchanged. No migrations or production database operations were run.

## Changes
- `src/modules/assets/models.js`: equipment images (up to three small data URLs), archive marker.
- `src/modules/assets/photos.js`: validates PNG/JPEG/WebP data URLs using existing profile-photo validation. Maximum 128 KiB per image, three images, duplicate inputs deduplicated. First image is the cover. Stored in MongoDB alongside the asset rather than using a third-party storage account. This is intended for small photos, not full-resolution invoices/documents.
- `src/modules/assets/routes.js`: supports `images` in asset create/edit; `[]` clears images. Inventory list returns only first image and joins assigned employee names. Detail returns full gallery. Employee self endpoint returns only own assigned assets, including photos. `GET /api/assets/employees` supplies active employee IDs and names for authorized assignment users (up to 2,000). Creating an asset with an employeeId requires assets.assign as well as assets.create; assignment is part of the same asset document save.
- `DELETE /api/assets/:id` with JSON `{ "reason": "..." }`: soft archive (RETIRED); requires assets.status and company-wide scope. Assigned assets must be returned first. History and photos remain. Active list excludes retired by default; filter `status=RETIRED` to inspect. `POST /api/assets/:id/restore` restores an explicitly archived asset's prior status. Legacy retired/disposed records without archive marker cannot be restored via this endpoint.
- `DELETE /api/assets/:id/local-fields/:key`: archive local field (retains recorded value). Existing category and reusable field archive uses PATCH active:false; templates likewise. `GET /api/assets/templates?includeArchived=true` includes archived templates for asset settings users; PATCH active:true restores a template.

## Install and test locally
Use the full backend package with the existing Flutter V3 package. Preserve `.env`, `.git`, node_modules and uncommitted local work. Verify local `MONGODB_URI` refers to `zktecho_attendance_test`, notifications/device connections are isolated, and `ATTENDANCE_TEST_ISOLATION=true` before starting. Do not run against production while testing.

```
npm run check
node --test tests/*.test.js
ATTENDANCE_TEST_ISOLATION=true MIDNIGHT_RESET_FROM=2026-12-02 npm run dev
```

Tested with Node 22 and dependencies from the user's package: 135/135 automated tests, including six new route tests with mocked storage and four new image validation tests. No live MongoDB or authenticated full HTTP/browser integration tests were performed. A JWT secret warning in test process is expected because private environment files are excluded. Keep local real test configuration unchanged.

## Local acceptance tests
1. Create a test category/field and register a test asset with photos and an assigned test employee. Verify employee name and cover in inventory; open details and check all photos.
2. Edit photo gallery, change cover, remove photo; reload page and verify persistence. Ensure existing asset details stay unchanged.
3. Return test asset, archive with reason, confirm hidden from active inventory, select Archived / retired filter, restore, verify status and history. Confirm assigned asset cannot be archived before return.
4. Archive/restore a reusable field, category and template; confirm archived field values are retained and new equipment no longer uses archived fields/templates.
5. Check employee self-service and permissions with separate non-admin test accounts. Verify no other employee's assets can be accessed from own-equipment endpoint.
6. Regression test attendance and midnight scheduler locally.

## Remaining limitations
- No full image decoding on server (existing profile-photo validator checks payload size/format signatures; PNG dimensions are checked; client decodes and bounds image dimensions). External object storage and larger image/attachment uploads are not implemented. Photos add to database/backup size; use small non-sensitive equipment photos.
- Existing V1 financial custom-field permission gap remains: standard prices/invoice/vendor/history have existing guards, but currency values stored in arbitrary custom fields do not yet have dedicated access controls. Restrict asset management to trusted test administrators pending that fix; do not deploy broadly yet. Employee self-service does not include arbitrary custom specifications in this release.
- Full Flutter compilation, visual layout testing and real MongoDB persistence testing must be done on the local machine before deployment. No changes to production or Bluehost/Vercel were made.
