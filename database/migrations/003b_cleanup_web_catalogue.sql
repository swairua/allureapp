-- =============================================================================
-- Cleanup: remove legacy Diag Solutions website catalogue
-- Run in cPanel phpMyAdmin against wayrusc1_allure after 003_allure_processing.sql
-- =============================================================================

DELETE FROM `web_variants`;
DELETE FROM `web_categories`;

-- Verify: both queries should return 0
-- SELECT COUNT(*) FROM web_variants;
-- SELECT COUNT(*) FROM web_categories;
