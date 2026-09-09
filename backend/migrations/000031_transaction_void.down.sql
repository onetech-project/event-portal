DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions
    WHERE name IN (
      'GET admin/tenants/:id/transactions',
      'POST admin/tenants/:id/transactions/:transaction_id/void'
    )
 );

DELETE FROM permissions
 WHERE name IN (
   'GET admin/tenants/:id/transactions',
   'POST admin/tenants/:id/transactions/:transaction_id/void'
 );

DROP INDEX IF EXISTS idx_tenant_transactions_live;

ALTER TABLE tenant_transactions
    DROP CONSTRAINT IF EXISTS tenant_transactions_void_is_attributed;

ALTER TABLE tenant_transactions
    DROP COLUMN IF EXISTS voided_by,
    DROP COLUMN IF EXISTS voided_at;
