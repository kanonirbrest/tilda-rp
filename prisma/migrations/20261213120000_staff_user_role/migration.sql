-- Роль персонала: сканер (как раньше) или кассир (только /kassa).
CREATE TYPE "StaffRole" AS ENUM ('SCANNER', 'CASHIER');
ALTER TABLE "StaffUser" ADD COLUMN "role" "StaffRole" NOT NULL DEFAULT 'SCANNER';
