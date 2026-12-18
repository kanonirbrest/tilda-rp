---
name: dei-prod-vm
description: >-
  Connects to the dei-tickets production VPS (Hoster), checks Docker Compose,
  and runs PostgreSQL there without printing secrets or customer contacts.
  Use when the user mentions the VM, VPS, Hoster, прод, SSH, 93.125.82.65,
  production database, postgres on the server, or a buyer/ticket export from production.
---

# Прод-VM dei-tickets

Локальный `.env.local` базу прода не содержит. Данные только на VM. Пароль Postgres в чат и в файлы репозитория не копировать. Контакты покупателей в вывод команд не печатать: считать агрегаты или писать сырой дамп в `tmp/` (папка в `.gitignore`), обработать, сырьё удалить, в ответе оставить количества и пути.

## Подключение

- Хост: `root@93.125.82.65`
- Ключ: `~/.ssh/hoster_ed25519`
- Каталог: `/opt/dei-tickets`
- Compose: `docker-compose.prod.yml --env-file .env.production`
- Postgres: сервис `postgres`, пользователь `dei`, база `dei_tickets`
- В `.env.production` есть `POSTGRES_PASSWORD`, отдельной `DATABASE_URL` нет. Для контейнера `app` compose задаёт `postgresql://dei:${POSTGRES_PASSWORD}@postgres:5432/dei_tickets`.

SSH из песочницы не работает. Любой вызов скриптов ниже запускать через Shell с `required_permissions: ["all"]`.

```bash
.cursor/skills/dei-prod-vm/scripts/ssh.sh
.cursor/skills/dei-prod-vm/scripts/psql.sh -At -c 'SELECT 1'
```

`ssh.sh` без аргументов открывает интерактивную сессию (для человека). Агенту передавать команду аргументом. `psql.sh` прокидывает аргументы в `psql` на VM; SQL можно отдать и через stdin.

Проверка, что VM жива:

```bash
.cursor/skills/dei-prod-vm/scripts/ssh.sh 'cd /opt/dei-tickets && docker compose -f docker-compose.prod.yml --env-file .env.production ps'
```

Имена переменных в env, без значений: `grep -E '^[A-Z0-9_]+=' .env.production | cut -d= -f1`.

Не выполнять `docker compose down -v`, `docker volume prune` и `docker volume rm`. Данные Postgres в томе `dei_pg_prod`. Деплой приложения (не базы) уже делает `.github/workflows/deploy-hoster.yml`: pull образа и `up -d --no-build app`.

## Запросы

Имена таблиц в кавычках: `"Customer"`, `"Order"`, `"Slot"`, `"Ticket"`, `"StaffUser"`.

Покупатели «Небо.Река» — слоты `kind = 'NEBO_REKA'` и заказы `status = 'PAID'`. Другие витрины: `NIGHT_OF_MUSEUMS`, `BELYE_NOCHI_18`, `GARDENS_OF_DREAMS`, `VIVALDI_CONCERT`, `DOM_ROZHDESTVA`.

Большой результат:

```bash
.cursor/skills/dei-prod-vm/scripts/psql.sh -At -c 'COPY (...) TO STDOUT WITH (FORMAT csv)' > tmp/export.csv
```

После обработки удалить `tmp/export.csv` и такой же файл на VM, если он создавался в `/tmp`.
