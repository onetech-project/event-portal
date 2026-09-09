-- The grants first, then the permissions: role_permissions references them.
DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions
    WHERE name IN (
      'GET admin/booths/:id/awards',
      'POST admin/booths/:id/awards/:entry_id/reverse'
    )
 );

DELETE FROM permissions
 WHERE name IN (
   'GET admin/booths/:id/awards',
   'POST admin/booths/:id/awards/:entry_id/reverse'
 );

DROP INDEX IF EXISTS visitor_point_ledger_one_reversal_per_entry;

ALTER TABLE visitor_point_ledger
    DROP COLUMN IF EXISTS reverses_ledger_entry_id;
