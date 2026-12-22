import Link from "next/link";
import "./home.css";

type NavItem = {
  href: string;
  label: string;
  hint?: string;
};

type NavGroup = {
  title: string;
  items: NavItem[];
};

const NAV_GROUPS: NavGroup[] = [
  {
    title: "Контакты",
    items: [
      { href: "/anketa", label: "Анкета", hint: "Сбор имени, даты рождения, телефона и email" },
      { href: "/users", label: "Пользователи", hint: "Список из базы, поиск и пагинация" },
    ],
  },
  {
    title: "Выставка",
    items: [
      { href: "/buy-tickets", label: "Купить билет", hint: "Основная витрина" },
      { href: "/buy-tickets-summer", label: "Лето", hint: "Летняя витрина" },
      { href: "/buy-tickets-smr", label: "Лето v2", hint: "Актуальная летняя витрина" },
    ],
  },
  {
    title: "События",
    items: [
      { href: "/dom-rozhdestva", label: "Дом Рождества 2026", hint: "Предпродажа с 6 ноября" },
      { href: "/nightofmuseums", label: "Ночь музеев" },
      { href: "/belye-nochi-18", label: "Белые ночи 18+" },
      { href: "/koncert-vivaldi", label: "Времена года. Антонио Вивальди", hint: "13 октября, 20:00" },
      { href: "/koncert-vivaldi/26-10", label: "Времена года. Антонио Вивальди", hint: "26 октября, 20:00" },
      { href: "/simfonicheskiy-orkestr", label: "Симфонический оркестр в Доме Рождества", hint: "6 января, 21:00" },
      { href: "/noch-v-stile-getsbi", label: "Ночь в стиле Гэтсби", hint: "2 января, 21:00 · иммерсивная вечеринка" },
    ],
  },
  {
    title: "Сады сновидений",
    items: [
      { href: "/sady-snovideniy", label: "6 июля", hint: "Вход 18:30 · шоу 20:00" },
      { href: "/sady-snovideniy-19-07", label: "19 июля, 17:00", hint: "Вход 15:30 · шоу 17:00" },
      { href: "/sady-snovideniy-19-07-2030", label: "19 июля, 20:30", hint: "Вход 19:00 · шоу 20:30" },
      { href: "/sady-snovideniy-20-07", label: "20 июля", hint: "Вход 18:30 · шоу 20:00" },
      { href: "/sady-snovideniy-17-08", label: "17 августа", hint: "Вход 18:30 · шоу 20:00" },
      { href: "/sady-snovideniy-18-08", label: "18 августа", hint: "Вход 18:30 · шоу 20:00" },
      { href: "/sady-snovideniy-07-09", label: "7 сентября", hint: "Вход 18:30 · шоу 20:00" },
      { href: "/sady-snovideniy-08-09", label: "8 сентября", hint: "Вход 18:30 · шоу 20:00" },
      { href: "/sady-snovideniy-20-10", label: "20 октября", hint: "Вход 18:30 · шоу 20:00" },
      { href: "/sady-snovideniy-07-11", label: "7 ноября", hint: "Вход 20:30 · шоу 21:00" },
    ],
  },
  {
    title: "Служебное",
    items: [
      { href: "/kassa", label: "Касса", hint: "Загрузка сеансов Дома Рождества" },
      { href: "/staff/login", label: "Вход персонала", hint: "Логин и пароль" },
      { href: "/staff/scan", label: "Сканер телефона", hint: "Камера QR" },
      { href: "/staff/scan/terminal", label: "Сканер терминала", hint: "ТСД, Keyboard Wedge" },
      { href: "/admin", label: "Админка", hint: "Заявки, сеансы, статистика" },
    ],
  },
];

export function HomeContent() {
  return (
    <div className="home-hub">
      <div className="home-hub__bg" aria-hidden>
        <span className="home-hub__orb home-hub__orb--a" />
        <span className="home-hub__orb home-hub__orb--b" />
      </div>

      <div className="home-hub__inner">
        <header className="home-hub__header">
          <p className="home-hub__brand">DEI</p>
          <h1 className="home-hub__title">Tickets</h1>
          <p className="home-hub__lead">Витрины, контакты и служебный доступ</p>
        </header>

        <div className="home-hub__groups">
          {NAV_GROUPS.map((group) => {
            const headingId = `nav-${group.title.replace(/\s+/g, "-").toLowerCase()}`;
            return (
              <section key={group.title} className="home-hub__group" aria-labelledby={headingId}>
                <h2 id={headingId} className="home-hub__group-title">
                  {group.title}
                </h2>
                <ul className="home-hub__list">
                  {group.items.map((item) => (
                    <li key={item.href}>
                      <Link href={item.href} className="home-hub__link">
                        <span className="home-hub__link-main">
                          <span className="home-hub__link-label">{item.label}</span>
                          {item.hint ? <span className="home-hub__link-hint">{item.hint}</span> : null}
                        </span>
                        <span className="home-hub__link-chev" aria-hidden>
                          →
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
