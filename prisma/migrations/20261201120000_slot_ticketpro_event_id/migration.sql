-- Загрузка сеансов: ID мероприятия Ticketpro (вручную в админке, Дом Рождества).
ALTER TABLE "Slot" ADD COLUMN IF NOT EXISTS "ticketproEventId" TEXT;
