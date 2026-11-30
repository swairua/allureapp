-- =============================================================================
-- Migration 003: Allure Organics raw-material and processed-goods tracking
-- =============================================================================
-- Purpose:
--   * Classify catalogue items as raw material / packaging / finished good
--   * Record purchases of unprocessed inputs (tomatoes, honey)
--   * Record production batches: inputs -> yield / wastage -> finished output
--   * Track packaging consumed and link all stock movements to their class/batch
--
-- Target: MySQL / MariaDB schema used by the live API at allure.wayrus.co.ke
--         (the native INT-id schema, see database/main.sql).
-- Safe to run more than once: all DDL guards against duplicate columns/tables
-- and all seed rows are INSERT ... WHERE NOT EXISTS.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1 & 2. Extend existing tables (guarded so the script can be re-run safely)
--        Uses information_schema checks for portability across MySQL/MariaDB.
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `allure_migration_003_columns`;

DELIMITER $$
CREATE PROCEDURE `allure_migration_003_columns`()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'item_class') THEN
    ALTER TABLE `products` ADD COLUMN `item_class` VARCHAR(30) NOT NULL DEFAULT 'finished_good' COMMENT 'raw_material | packaging | finished_good';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'shelf_life_days') THEN
    ALTER TABLE `products` ADD COLUMN `shelf_life_days` INT DEFAULT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_NAME = 'products' AND TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'batch_tracked') THEN
    ALTER TABLE `products` ADD COLUMN `batch_tracked` TINYINT DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND INDEX_NAME = 'idx_products_item_class') THEN
    CREATE INDEX `idx_products_item_class` ON `products` (`item_class`);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_movements' AND COLUMN_NAME = 'inventory_class') THEN
    ALTER TABLE `stock_movements` ADD COLUMN `inventory_class` VARCHAR(30) DEFAULT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_movements' AND COLUMN_NAME = 'batch_id') THEN
    ALTER TABLE `stock_movements` ADD COLUMN `batch_id` INT DEFAULT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_movements' AND INDEX_NAME = 'idx_stock_movements_batch') THEN
    CREATE INDEX `idx_stock_movements_batch` ON `stock_movements` (`batch_id`);
  END IF;
END$$
DELIMITER ;

CALL `allure_migration_003_columns`();
DROP PROCEDURE IF EXISTS `allure_migration_003_columns`;

-- -----------------------------------------------------------------------------
-- 3. Raw-material purchases (tomatoes, honey, packaging buys)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `raw_material_purchases` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `company_id` INT NOT NULL,
  `supplier_id` INT DEFAULT NULL,
  `product_id` INT NOT NULL,
  `purchase_number` VARCHAR(100) NOT NULL,
  `purchase_date` DATE DEFAULT (CURDATE()),
  `quantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `unit_cost` DECIMAL(15,2) DEFAULT 0,
  `total_cost` DECIMAL(15,2) DEFAULT 0,
  `invoice_reference` VARCHAR(100) DEFAULT NULL,
  `notes` TEXT,
  `status` VARCHAR(30) DEFAULT 'received',
  `created_by` INT DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_raw_purchase_number` (`purchase_number`),
  INDEX `idx_raw_purchase_company` (`company_id`),
  INDEX `idx_raw_purchase_product` (`product_id`),
  INDEX `idx_raw_purchase_date` (`purchase_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 4. Production batches
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `production_batches` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `company_id` INT NOT NULL,
  `batch_number` VARCHAR(100) NOT NULL,
  `finished_product_id` INT NOT NULL,
  `batch_date` DATE DEFAULT (CURDATE()),
  `status` VARCHAR(30) DEFAULT 'draft',
  `planned_quantity` DECIMAL(12,3) DEFAULT 0,
  `output_quantity` DECIMAL(12,3) DEFAULT 0,
  `wastage_quantity` DECIMAL(12,3) DEFAULT 0,
  `yield_percentage` DECIMAL(6,2) DEFAULT 0,
  `total_input_cost` DECIMAL(15,2) DEFAULT 0,
  `packaging_cost` DECIMAL(15,2) DEFAULT 0,
  `unit_cost` DECIMAL(15,2) DEFAULT 0,
  `notes` TEXT,
  `completed_at` TIMESTAMP NULL DEFAULT NULL,
  `created_by` INT DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_production_batch_number` (`batch_number`),
  INDEX `idx_production_batch_company` (`company_id`),
  INDEX `idx_production_batch_product` (`finished_product_id`),
  INDEX `idx_production_batch_status` (`status`),
  INDEX `idx_production_batch_date` (`batch_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 5. Batch lines: raw inputs consumed, finished output, packaging used
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `batch_inputs` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `batch_id` INT NOT NULL,
  `product_id` INT NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `unit_cost` DECIMAL(15,2) DEFAULT 0,
  `line_cost` DECIMAL(15,2) DEFAULT 0,
  `notes` TEXT,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_batch_inputs_batch` (`batch_id`),
  INDEX `idx_batch_inputs_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `batch_outputs` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `batch_id` INT NOT NULL,
  `product_id` INT NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `unit_cost` DECIMAL(15,2) DEFAULT 0,
  `line_cost` DECIMAL(15,2) DEFAULT 0,
  `notes` TEXT,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_batch_outputs_batch` (`batch_id`),
  INDEX `idx_batch_outputs_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `packaging_usage` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `batch_id` INT NOT NULL,
  `product_id` INT NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `unit_cost` DECIMAL(15,2) DEFAULT 0,
  `line_cost` DECIMAL(15,2) DEFAULT 0,
  `notes` TEXT,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_packaging_usage_batch` (`batch_id`),
  INDEX `idx_packaging_usage_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 6. Seed categories (company_id = 1, the live Allure company)
-- -----------------------------------------------------------------------------
INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Raw Materials', 'Unprocessed inputs: tomatoes, honey and other farm produce', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Raw Materials');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Packaging', 'Jars, bottles, labels, cartons and other packaging supplies', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Packaging');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Tomato Sauces', 'Premium organic tomato sauces', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Tomato Sauces');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Chilly & Hot Sauces', 'Chilly, hot and hot & sweet sauces', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Chilly & Hot Sauces');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Choma Sauce', 'Rich sauce for grilled meat and barbecue', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Choma Sauce');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Tomato Ketchup', 'Classic organic tomato ketchup', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Tomato Ketchup');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Raw Honey', 'Unprocessed and pure natural honey', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Raw Honey');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Organic Honey', 'Certified organic honey', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Organic Honey');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'White Vinegar', 'White vinegar for cooking and pickling', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'White Vinegar');

INSERT INTO `product_categories` (`company_id`, `name`, `description`, `is_active`)
SELECT 1, 'Bulk & Wholesale', 'Bulk 2kg and 5kg packs', 1
WHERE NOT EXISTS (SELECT 1 FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Bulk & Wholesale');

-- -----------------------------------------------------------------------------
-- 7. Seed raw materials and packaging
-- -----------------------------------------------------------------------------
INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Raw Materials' LIMIT 1),
       'Fresh Tomatoes', 'RAW-TOMATO', 'kg', 0, 0, 'raw_material', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'RAW-TOMATO');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Raw Materials' LIMIT 1),
       'Raw Honey', 'RAW-HONEY', 'kg', 0, 0, 'raw_material', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'RAW-HONEY');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Packaging' LIMIT 1),
       'Glass Jar 250g', 'PKG-JAR-250', 'pcs', 0, 0, 'packaging', 0, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'PKG-JAR-250');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Packaging' LIMIT 1),
       'Honey Bottle 300g', 'PKG-BOTTLE-300', 'pcs', 0, 0, 'packaging', 0, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'PKG-BOTTLE-300');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Packaging' LIMIT 1),
       'Vinegar Bottle 700g', 'PKG-BOTTLE-700', 'pcs', 0, 0, 'packaging', 0, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'PKG-BOTTLE-700');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Packaging' LIMIT 1),
       'Printed Labels', 'PKG-LABEL', 'pcs', 0, 0, 'packaging', 0, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'PKG-LABEL');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Packaging' LIMIT 1),
       'Cartons', 'PKG-CARTON', 'pcs', 0, 0, 'packaging', 0, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'PKG-CARTON');

-- -----------------------------------------------------------------------------
-- 8. Seed finished goods from the Allure Organics website range
--    (unit_price = 0 placeholder: set the real selling price in Product settings)
-- -----------------------------------------------------------------------------
INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Tomato Sauces' LIMIT 1),
       'Allure Tomato Sauce 250g', 'FG-TOMATO-250', 'pcs', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-TOMATO-250');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Chilly & Hot Sauces' LIMIT 1),
       'Allure Chilly Sauce 250g', 'FG-CHILLY-250', 'pcs', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-CHILLY-250');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Chilly & Hot Sauces' LIMIT 1),
       'Allure Hot & Sweet Sauce 250g', 'FG-HOTSWEET-250', 'pcs', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-HOTSWEET-250');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Choma Sauce' LIMIT 1),
       'Allure Choma Sauce 400g', 'FG-CHOMA-400', 'pcs', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-CHOMA-400');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Tomato Ketchup' LIMIT 1),
       'Allure Tomato Ketchup', 'FG-KETCHUP', 'bottle', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-KETCHUP');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Raw Honey' LIMIT 1),
       'Allure Pure Natural Honey 300g', 'FG-HONEY-300', 'pcs', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-HONEY-300');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Organic Honey' LIMIT 1),
       'Allure Organic Honey', 'FG-ORGANIC-HONEY', 'jar', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-ORGANIC-HONEY');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'White Vinegar' LIMIT 1),
       'Allure White Vinegar 700g', 'FG-VINEGAR-700', 'pcs', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-VINEGAR-700');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Bulk & Wholesale' LIMIT 1),
       'Allure Chilly Bulk 2kg', 'FG-BULK-CHILLY-2', 'pcs', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-BULK-CHILLY-2');

INSERT INTO `products` (`company_id`, `category_id`, `name`, `sku`, `unit_of_measure`, `unit_price`, `cost_price`, `item_class`, `batch_tracked`, `status`)
SELECT 1, (SELECT id FROM `product_categories` WHERE `company_id` = 1 AND `name` = 'Bulk & Wholesale' LIMIT 1),
       'Allure Chilly Bulk 5kg', 'FG-BULK-CHILLY-5', 'pcs', 0, 0, 'finished_good', 1, 'active'
WHERE NOT EXISTS (SELECT 1 FROM `products` WHERE `sku` = 'FG-BULK-CHILLY-5');

-- =============================================================================
-- End of migration 003
-- =============================================================================
