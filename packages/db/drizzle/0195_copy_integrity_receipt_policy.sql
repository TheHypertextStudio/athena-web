-- The copy guards run as docket_template_copy_integrity and read change_set, so PostgreSQL
-- evaluates that table's row policy as this role. 0194 removed the PUBLIC execute right the
-- policy function relied on, which made every template copy fail with a permission error.
GRANT
EXECUTE ON FUNCTION public.docket_template_review_receipt_access (text, text) TO docket_template_copy_integrity;
