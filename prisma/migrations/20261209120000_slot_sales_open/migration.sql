-- Ручное закрытие продаж на сеанс (витрина и оформление). По умолчанию продажи открыты.
ALTER TABLE "Slot" ADD COLUMN IF NOT EXISTS "salesOpen" BOOLEAN NOT NULL DEFAULT true;
