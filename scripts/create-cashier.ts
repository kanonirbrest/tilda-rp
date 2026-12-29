/**
 * Создаёт или обновляет пользователя кассы (роль CASHIER) в БД. Больше ничего не трогает
 * (в отличие от prisma/seed.ts, который сбрасывает admin и переписывает слоты).
 *
 * Запуск (пароль и строку подключения передавать в команде, в файлы не записывать):
 *   DATABASE_URL="<прод-урл>" CASHIER_PASSWORD="<пароль>" npx tsx scripts/create-cashier.ts
 * Необязательно:
 *   CASHIER_LOGIN=cashier   (по умолчанию cashier)
 */

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const login = (process.env.CASHIER_LOGIN ?? "cashier").trim();
const password = process.env.CASHIER_PASSWORD ?? "";

if (!process.env.DATABASE_URL) {
  console.error("Нужна переменная DATABASE_URL.");
  process.exit(1);
}
if (password.length < 8) {
  console.error("Нужна переменная CASHIER_PASSWORD длиной не меньше 8 символов.");
  process.exit(1);
}

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.staffUser.upsert({
    where: { login },
    update: { passwordHash, role: "CASHIER" },
    create: { login, passwordHash, role: "CASHIER" },
    select: { id: true, login: true, role: true },
  });
  console.info(`Готово: ${user.login} (${user.role}), id=${user.id}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
