# Процессы BAAG

[BAAG в графе](README.md) · [Модель](metamodel.md) · [Процессы](processes.md) · [Экраны и обмен](interfaces.md) · [Проверки](coverage.md)

В заголовке каждого процесса указаны цель и событие начала. Первая строка — вход в процесс. Столбец «Действуют» отделяет человека, агента и службу. Если указано несколько участников, каждый выполняет свою часть в пределах [прав](../platform/access.md). Права сотрудника на весь процесс из этого списка не следуют.

«Читает» и «Меняет» относятся к типам объектов. Разрешение читать исходные данные всегда проверяется для конкретного проекта. «Меняет» включает создание новой версии и указывает возможные эффекты по всем исходам вместе. Чтение не даёт права записи. Номер шага сохраняется при перестановке. Одна операция может создать несколько записей, например при выпуске. Переход к другому процессу передаёт результат или открывает отдельное обращение. Переходы не задают зависимости задач исполнителей.

**Общие исходы для каждого шага.** Отзыв прав прекращает действие. Конфликт версии сохраняет прежнее состояние и ввод автора. Неизвестный результат требует сверки по исходному намерению. Простой повтор после зафиксированного успеха возвращает прежний результат в пределах текущих прав. Если указан переход к ожиданию, условие продолжения — устранение причины с повторной проверкой полномочий и версий. Таймауты берутся из связанного правила. Бессрочные пользовательские черновики сохраняются до решения пользователя в пределах срока проекта.

**Условия переходов.** Принимающий процесс получает предмет, его версию и основание вызова из исхода предыдущего шага. Для любого действия с личным подтверждением платформа выпускает, проверяет и погашает запрос [O4](catalog.md#o4) по правилам [A2](coverage.md#a2). Аудит [O23](catalog.md#o23) и перепроверка доступа общие для защищённых действий. В таблице они повторены в тех местах, где определяют исход. Получение разрешения на внешний эффект и назначение исполнителя разделены. Когда шагу нужна машина, он передаёт требования в [W16](processes.md#w16) и продолжается с подтверждённым назначением через [W17](processes.md#w17). Нельзя начать работу по одному прогнозу.

[Справочник участников и данных](catalog.md) · [Источники и проверка каждого правила](coverage.md)

<a name="w1"></a>

## W1 — Подключиться к проекту

[Цель Z1](README.md#z1) · Вход, приглашение или восстановление учётной записи.

Экраны [E1](interfaces.md#e1) · [E2](interfaces.md#e2) · Обмен [X1](interfaces.md#x1) · Примеры [AC01](coverage.md#ac01) · [AC17](coverage.md#ac17) · [AC53](coverage.md#ac53)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s1"></a>**S1** Установить личность и проверить приглашение | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H3](catalog.md#h3) · [H15](catalog.md#h15) | [O1](catalog.md#o1) · [O2](catalog.md#o2) | [O3](catalog.md#o3) | [A1](coverage.md#a1) · [A3](coverage.md#a3) | Успех → [S2](processes.md#s2). Чужое или истёкшее приглашение отклонить без нового членства |
| <a name="s2"></a>**S2** Принять приглашение, открыть проект или завершить восстановление | [H5](catalog.md#h5) | [O1](catalog.md#o1) · [O2](catalog.md#o2) · [O3](catalog.md#o3) | [O2](catalog.md#o2) · [O3](catalog.md#o3) · [O23](catalog.md#o23) | [A1](coverage.md#a1) · [A2](coverage.md#a2) | Показать доступные проекты. Для нового проекта → [S58](processes.md#s58). После восстановления закрыть старые сессии и подключения, запросить новое средство. Без права отказать |
| <a name="s58"></a>**S58** Выбрать или создать пространство, создать проект и закрепить первое членство владельца | [H1](catalog.md#h1) · [H5](catalog.md#h5) | [O1](catalog.md#o1) · [O3](catalog.md#o3) | [O1](catalog.md#o1) · [O2](catalog.md#o2) · [O23](catalog.md#o23) | [A1](coverage.md#a1) · [U1](coverage.md#u1) · [C1](coverage.md#c1) | Созданы вместе → обзор [W3](processes.md#w3) или первая ветка [W5](processes.md#w5). Без подтверждённой сессии отказать. Повтор → тот же проект |

<a name="w2"></a>

## W2 — Выдать и отозвать доступ

[Цель Z1](README.md#z1) · Владелец меняет состав участников, подключений или доверие.

Экраны [E15](interfaces.md#e15) · Обмен [X2](interfaces.md#x2) · Примеры [AC17](coverage.md#ac17)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s3"></a>**S3** Выбрать участника, роль, подключение или политику среды | [H1](catalog.md#h1) | [O1](catalog.md#o1) · [O2](catalog.md#o2) · [O19](catalog.md#o19) | [O4](catalog.md#o4) | [RL1](coverage.md#rl1) · [A1](coverage.md#a1) · [A2](coverage.md#a2) · [D1](coverage.md#d1) | Допустимое изменение → [S4](processes.md#s4). Запретить удаление последнего владельца |
| <a name="s4"></a>**S4** Зафиксировать новую область и пересмотреть активный доступ | [H5](catalog.md#h5) | [O4](catalog.md#o4) · [O2](catalog.md#o2) · [O3](catalog.md#o3) · [O19](catalog.md#o19) · [O29](catalog.md#o29) | [O2](catalog.md#o2) · [O3](catalog.md#o3) · [O19](catalog.md#o19) · [O23](catalog.md#o23) · [O29](catalog.md#o29) | [A1](coverage.md#a1) · [A3](coverage.md#a3) · [A5](coverage.md#a5) · [C3](coverage.md#c3) · [A2](coverage.md#a2) | Оповестить зависимые действия. При изменении версии перечитать права |

<a name="w3"></a>

## W3 — Прочитать и объяснить версию

[Открытие старого снимка, поиск и выбор версии](../specification/workspace.md#если-у-проекта-уже-есть-история)

[Цель Z2](README.md#z2) · Пользователь ищет термин, открывает ссылку или меняет представление.

Экраны [E3](interfaces.md#e3) · [E4](interfaces.md#e4) · [E5](interfaces.md#e5) · Обмен [X3](interfaces.md#x3) · Примеры [AC02](coverage.md#ac02) · [AC10](coverage.md#ac10) · [AC11](coverage.md#ac11) · [AC18](coverage.md#ac18) · [AC45](coverage.md#ac45)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s5"></a>**S5** Найти область, элемент или событие по доступной версии | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H3](catalog.md#h3) · [H4](catalog.md#h4) | [O1](catalog.md#o1) · [O2](catalog.md#o2) · [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O9](catalog.md#o9) · [O12](catalog.md#o12) | — | [U1](coverage.md#u1) · [G1](coverage.md#g1) · [C2](coverage.md#c2) · [A1](coverage.md#a1) | Есть данные → [S6](processes.md#s6). При пустом проекте предложить [W5](processes.md#w5) автору. Нет доступа → отказ |
| <a name="s6"></a>**S6** Показать определения, связи и основания выбранной версии | [H5](catalog.md#h5) | [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O8](catalog.md#o8) · [O23](catalog.md#o23) | — | [G3](coverage.md#g3) · [U2](coverage.md#u2) · [U4](coverage.md#u4) · [C2](coverage.md#c2) | Выдать страницу и продолжение из того же снимка. При отставании поиска указать версию |

<a name="w4"></a>

## W4 — Изменить граф

[Смысл полей и связей](../specification/semantics.md) · [Сохранение в одной ветке](../specification/collaboration.md#сохранение-в-одной-ветке)

[Цель Z2](README.md#z2) · В открытой ветке выбран элемент, связь, вложение или группа правок.

Экраны [E6](interfaces.md#e6) · Обмен [X4](interfaces.md#x4) · Примеры [AC02](coverage.md#ac02) · [AC03](coverage.md#ac03) · [AC04](coverage.md#ac04) · [AC09](coverage.md#ac09) · [AC10](coverage.md#ac10) · [AC18](coverage.md#ac18)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s7"></a>**S7** Подготовить графовую правку и проверить входы | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H4](catalog.md#h4) | [O3](catalog.md#o3) · [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O8](catalog.md#o8) | — | [G1](coverage.md#g1) · [G2](coverage.md#g2) · [U2](coverage.md#u2) · [C4](coverage.md#c4) · [A3](coverage.md#a3) | Смысловая правка → [S8](processes.md#s8). Изменение вида сохранить как настройку. Повреждённый файл изолировать |
| <a name="s8"></a>**S8** Сверить ревизию и сохранить изменения вместе | [H5](catalog.md#h5) | [O5](catalog.md#o5) · [O7](catalog.md#o7) | [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O23](catalog.md#o23) | [G3](coverage.md#g3) · [C1](coverage.md#c1) · [C2](coverage.md#c2) · [U4](coverage.md#u4) | Вернуть новую версию. При конфликте передать в [W7](processes.md#w7). При обрыве сверить то же намерение |

<a name="w5"></a>

## W5 — Открыть и вести ветку

[Первая ветка мастерской](../specification/workspace.md#первые-десять-минут-в-пустом-проекте) · [Две ветки и одна база](../specification/collaboration.md#две-ветки-и-одна-база)

[Цель Z3](README.md#z3) · Есть идея, внешний источник или существующий проект.

Экраны [E3](interfaces.md#e3) · [E5](interfaces.md#e5) · Обмен [X4](interfaces.md#x4) · Примеры [AC01](coverage.md#ac01) · [AC54](coverage.md#ac54)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s9"></a>**S9** Задать цель, выбрать базу или внешний источник | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H4](catalog.md#h4) | [O1](catalog.md#o1) · [O12](catalog.md#o12) | [O7](catalog.md#o7) | [U1](coverage.md#u1) · [G1](coverage.md#g1) · [RL2](coverage.md#rl2) | Новая либо существующая ветка → [S10](processes.md#s10). Отсутствие релиза допустимо |
| <a name="s10"></a>**S10** Выбрать ручную правку, обсуждение, архив или продолжение | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H4](catalog.md#h4) | [O7](catalog.md#o7) · [O8](catalog.md#o8) | [O7](catalog.md#o7) · [O8](catalog.md#o8) | [U2](coverage.md#u2) · [U3](coverage.md#u3) · [RL2](coverage.md#rl2) | Для правки [W4](processes.md#w4), для помощи [W6](processes.md#w6). При архиве снять готовность включающих RC. При отзыве доступа остановиться |

<a name="w6"></a>

## W6 — Подготовить предложение с агентом

[Подготовка через MCP](../specification/collaboration.md#один-результат-через-сайт-и-через-mcp) · [Сравнение с ручным режимом](../quality/authoring.md#5-сравнить-человека-и-подключённого-помощника)

[Цель Z3](README.md#z3) · Пользователь выбирает область и доступное подключение.

Экраны [E7](interfaces.md#e7) · Обмен [X3](interfaces.md#x3) · [X5](interfaces.md#x5) · Примеры [AC08](coverage.md#ac08) · [AC55](coverage.md#ac55)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s11"></a>**S11** Выбрать область, поставщика и допустимые затраты. Человек может выдать или отозвать своё разрешение | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H3](catalog.md#h3) · [H4](catalog.md#h4) | [O2](catalog.md#o2) · [O3](catalog.md#o3) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O27](catalog.md#o27) | [O3](catalog.md#o3) · [O23](catalog.md#o23) | [A3](coverage.md#a3) · [U3](coverage.md#u3) · [I3](coverage.md#i3) | Запрос в согласованных пределах → [S12](processes.md#s12). При отказе сохранить ручной путь. Платная операция требует [W24](processes.md#w24). Агент не выдаёт себе разрешений |
| <a name="s12"></a>**S12** Вернуть ответ с основаниями или предложить изменение в выбранной ветке | [H4](catalog.md#h4) · [H5](catalog.md#h5) · [H16](catalog.md#h16) | [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O8](catalog.md#o8) | [O8](catalog.md#o8) | [U3](coverage.md#u3) · [A3](coverage.md#a3) · [RL1](coverage.md#rl1) | Чтение → ответ без записи в проект. С правом подготовки → обсуждение, [W4](processes.md#w4) или [W8](processes.md#w8). Вне полномочий отказать |

<a name="w7"></a>

## W7 — Разрешить вопрос или конфликт

[Разрешение конфликта](../specification/collaboration.md#экран-разрешения) · [Разбор двух авторов](../quality/authoring.md#2-один-пакет-два-автора-три-попытки)

[Цель Z3](README.md#z3) · Поступило замечание, ответ либо параллельная правка.

Экраны [E8](interfaces.md#e8) · Обмен [X4](interfaces.md#x4) · Примеры [AC09](coverage.md#ac09) · [AC22](coverage.md#ac22)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s13"></a>**S13** Зафиксировать вопрос с адресом, версиями и примером | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H4](catalog.md#h4) | [O5](catalog.md#o5) · [O7](catalog.md#o7) · [O10](catalog.md#o10) | [O8](catalog.md#o8) | [V1](coverage.md#v1) · [U3](coverage.md#u3) | Нужен выбор поведения → [S14](processes.md#s14) владельцу. Редакционное исправление → [S14](processes.md#s14) автору |
| <a name="s14"></a>**S14** Выбрать вариант, обновить ветку и связать пример | [H1](catalog.md#h1) · [H2](catalog.md#h2) | [O7](catalog.md#o7) · [O8](catalog.md#o8) · [O12](catalog.md#o12) | [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O8](catalog.md#o8) | [V1](coverage.md#v1) · [RL2](coverage.md#rl2) · [C2](coverage.md#c2) | Для правки [W4](processes.md#w4), после согласования [W8](processes.md#w8). При новом конфликте вернуться к [S13](processes.md#s13) либо отложить |

<a name="w8"></a>

## W8 — Собрать кандидата

[Цель Z5](README.md#z5) · Автор выбрал версии веток и актуальную базу.

Экраны [E9](interfaces.md#e9) · Обмен [X4](interfaces.md#x4) · Примеры [AC08](coverage.md#ac08) · [AC12](coverage.md#ac12) · [AC13](coverage.md#ac13) · [AC54](coverage.md#ac54)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s15"></a>**S15** Сопоставить целые ветки с текущей базой | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H4](catalog.md#h4) | [O7](catalog.md#o7) · [O8](catalog.md#o8) · [O12](catalog.md#o12) | — | [RL2](coverage.md#rl2) · [G3](coverage.md#g3) | Совместимы → [S16](processes.md#s16). Конфликт → [W7](processes.md#w7). Без разницы завершить, кроме принятия первой базы по [I2](coverage.md#i2) |
| <a name="s16"></a>**S16** Сохранить итоговый снимок и версии входов | [H5](catalog.md#h5) | [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O12](catalog.md#o12) | [O6](catalog.md#o6) · [O9](catalog.md#o9) | [RL2](coverage.md#rl2) · [C1](coverage.md#c1) | Запустить [W9](processes.md#w9). Если состав успел измениться, запросить новое сравнение |

<a name="w9"></a>

## W9 — Проверить и представить изменения

[Проверка условий](../specification/validation.md) · [Замечания на точной границе](../specification/studio-check.md)

[Цель Z4](README.md#z4) · Создан кандидат или требуется новый отчёт.

Экраны [E10](interfaces.md#e10) · [E11](interfaces.md#e11) · Обмен [X4](interfaces.md#x4) · Примеры [AC04](coverage.md#ac04) · [AC05](coverage.md#ac05) · [AC06](coverage.md#ac06) · [AC07](coverage.md#ac07) · [AC12](coverage.md#ac12) · [AC52](coverage.md#ac52)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s17"></a>**S17** Проверить полноту, противоречия, последствия и выполнимость | [H5](catalog.md#h5) · [H8](catalog.md#h8) | [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O8](catalog.md#o8) · [O9](catalog.md#o9) · [O12](catalog.md#o12) | [O10](catalog.md#o10) | [G2](coverage.md#g2) · [G4](coverage.md#g4) · [V1](coverage.md#v1) · [V2](coverage.md#v2) · [G3](coverage.md#g3) | Передать в [S18](processes.md#s18) также отрицательные и неполные результаты. Недоступность проверки не означает успех |
| <a name="s18"></a>**S18** Представить разницу, полное состояние, риски и пределы | [H5](catalog.md#h5) | [O6](catalog.md#o6) · [O9](catalog.md#o9) · [O10](catalog.md#o10) · [O12](catalog.md#o12) · [O19](catalog.md#o19) · [O27](catalog.md#o27) | [O9](catalog.md#o9) · [O11](catalog.md#o11) | [V3](coverage.md#v3) · [RL2](coverage.md#rl2) | Готово → предложить [W10](processes.md#w10) владельцу. Пробел → [W7](processes.md#w7). Устарело → [W8](processes.md#w8). Неполная проверка → ожидание |

<a name="w10"></a>

## W10 — Принять решение о выпуске

[Цель Z5](README.md#z5) · Владелец открыл готового кандидата.

Экраны [E11](interfaces.md#e11) · [E12](interfaces.md#e12) · Обмен [X2](interfaces.md#x2) · Примеры [AC10](coverage.md#ac10) · [AC11](coverage.md#ac11) · [AC13](coverage.md#ac13) · [AC14](coverage.md#ac14) · [AC15](coverage.md#ac15) · [AC16](coverage.md#ac16) · [AC19](coverage.md#ac19) · [AC53](coverage.md#ac53) · [AC54](coverage.md#ac54)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s19"></a>**S19** Прочитать презентацию, выбрать предел, вернуть или запросить подтверждение | [H1](catalog.md#h1) | [O2](catalog.md#o2) · [O9](catalog.md#o9) · [O10](catalog.md#o10) · [O11](catalog.md#o11) · [O19](catalog.md#o19) · [O27](catalog.md#o27) | [O4](catalog.md#o4) · [O8](catalog.md#o8) · [O9](catalog.md#o9) | [V3](coverage.md#v3) · [RL3](coverage.md#rl3) · [A2](coverage.md#a2) | Изменён предел → обновить представление через [S18](processes.md#s18). Личное действие → [S20](processes.md#s20). Возврат с причиной → [W7](processes.md#w7). Закрытие страницы сохраняет кандидата |
| <a name="s20"></a>**S20** Проверить полномочия, намерение и действительность решения | [H5](catalog.md#h5) | [O1](catalog.md#o1) · [O2](catalog.md#o2) · [O3](catalog.md#o3) · [O4](catalog.md#o4) · [O7](catalog.md#o7) · [O8](catalog.md#o8) · [O9](catalog.md#o9) · [O10](catalog.md#o10) · [O11](catalog.md#o11) · [O12](catalog.md#o12) · [O19](catalog.md#o19) · [O23](catalog.md#o23) · [O27](catalog.md#o27) | — | [RL1](coverage.md#rl1) · [RL3](coverage.md#rl3) · [A2](coverage.md#a2) · [C2](coverage.md#c2) | Новый действительный запрос → [S21](processes.md#s21). Прежний успех → квитанция при наличии прав. Неизвестно → сверка. Устарело → пересмотр |
| <a name="s21"></a>**S21** Зафиксировать выпуск с окончательной сверкой всех условий | [H5](catalog.md#h5) | [O1](catalog.md#o1) · [O2](catalog.md#o2) · [O3](catalog.md#o3) · [O4](catalog.md#o4) · [O7](catalog.md#o7) · [O8](catalog.md#o8) · [O9](catalog.md#o9) · [O10](catalog.md#o10) · [O11](catalog.md#o11) · [O12](catalog.md#o12) · [O19](catalog.md#o19) · [O23](catalog.md#o23) · [O27](catalog.md#o27) | [O1](catalog.md#o1) · [O4](catalog.md#o4) · [O7](catalog.md#o7) · [O9](catalog.md#o9) · [O12](catalog.md#o12) · [O23](catalog.md#o23) | [RL3](coverage.md#rl3) · [C1](coverage.md#c1) · [C3](coverage.md#c3) | Одна версия и обязательство [W12](processes.md#w12). Конкурирующий выпуск → пересборка. Сбой до фиксации не даёт релиза |

<a name="w11"></a>

## W11 — Сравнить версии и восстановить содержание

[Цель Z5](README.md#z5) · Выбрана историческая версия.

Экраны [E13](interfaces.md#e13) · Обмен [X3](interfaces.md#x3) · [X4](interfaces.md#x4) · Примеры [AC16](coverage.md#ac16)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s22"></a>**S22** Прочитать различия двух снимков и прежние основания | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H3](catalog.md#h3) · [H4](catalog.md#h4) | [O6](catalog.md#o6) · [O10](catalog.md#o10) · [O11](catalog.md#o11) · [O12](catalog.md#o12) | — | [V2](coverage.md#v2) · [RL4](coverage.md#rl4) | Просмотр завершён. Автор может выбрать [S23](processes.md#s23). Нет версии → пояснить |
| <a name="s23"></a>**S23** Создать ветку восстановления от текущего релиза | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H4](catalog.md#h4) | [O6](catalog.md#o6) · [O12](catalog.md#o12) | [O7](catalog.md#o7) | [RL4](coverage.md#rl4) · [RL2](coverage.md#rl2) | Перейти к [W8](processes.md#w8). При адаптации выделить отклонения. Нет разницы → без выпуска |

<a name="w12"></a>

## W12 — Определить цель реализации

[Цель Z6](README.md#z6) · Получен релиз или изменён предел исполнения.

Экраны [E14](interfaces.md#e14) · Обмен [X10](interfaces.md#x10) · Примеры [AC19](coverage.md#ac19) · [AC20](coverage.md#ac20) · [AC49](coverage.md#ac49)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s24"></a>**S24** Сопоставить релиз и действующий предел поручения | [H6](catalog.md#h6) | [O12](catalog.md#o12) · [O13](catalog.md#o13) · [O19](catalog.md#o19) | [O13](catalog.md#o13) | [P1](coverage.md#p1) · [C3](coverage.md#c3) | Только спецификация → завершить. Уже обработано → прежний цикл. Иначе [S25](processes.md#s25) |
| <a name="s25"></a>**S25** Сравнить соседние снимки и реальное состояние цели | [H6](catalog.md#h6) · [H8](catalog.md#h8) | [O6](catalog.md#o6) · [O12](catalog.md#o12) · [O13](catalog.md#o13) · [O19](catalog.md#o19) · [O20](catalog.md#o20) · [O22](catalog.md#o22) | [O13](catalog.md#o13) | [P2](coverage.md#p2) · [D1](coverage.md#d1) | Условия известны → [W13](processes.md#w13). Неизвестны → инвентаризация без записи. Нужна машина → [W16](processes.md#w16) |

<a name="w13"></a>

## W13 — Составить и независимо проверить план

[Цель Z6](README.md#z6) · Нужно исполнение в пределах поручения.

Экраны [E14](interfaces.md#e14) · Примеры [AC21](coverage.md#ac21) · [AC22](coverage.md#ac22) · [AC49](coverage.md#ac49)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s26"></a>**S26** Выделить эпик, истории и задачи с критериями и зависимостями | [H7](catalog.md#h7) | [O6](catalog.md#o6) · [O13](catalog.md#o13) · [O22](catalog.md#o22) | [O14](catalog.md#o14) · [O15](catalog.md#o15) | [P2](coverage.md#p2) · [P3](coverage.md#p3) | Предложение → [S27](processes.md#s27). Нет средства планирования → ожидание. Пробел бизнеса → [W7](processes.md#w7) |
| <a name="s27"></a>**S27** Независимо проверить покрытие, полномочия и порядок | [H8](catalog.md#h8) · [H6](catalog.md#h6) | [O13](catalog.md#o13) · [O14](catalog.md#o14) · [O15](catalog.md#o15) · [O19](catalog.md#o19) · [O30](catalog.md#o30) | [O14](catalog.md#o14) · [O22](catalog.md#o22) | [P3](coverage.md#p3) · [P4](coverage.md#p4) · [F3](coverage.md#f3) | Принят → [W16](processes.md#w16). Для оценки дефицитов [S32](processes.md#s32) без назначения. Дефект → [S26](processes.md#s26) до лимита. Нет проверки → ожидание. При исчерпании [W14](processes.md#w14) |

<a name="w14"></a>

## W14 — Управлять ходом работ

[Цель Z6](README.md#z6) · Получен результат, запрос паузы, отмена или следующий релиз.

Экраны [E14](interfaces.md#e14) · Обмен [X2](interfaces.md#x2) · Примеры [AC20](coverage.md#ac20) · [AC22](coverage.md#ac22) · [AC23](coverage.md#ac23) · [AC31](coverage.md#ac31)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s28"></a>**S28** Сверить активную цель, результат и оставшиеся пределы | [H6](catalog.md#h6) | [O12](catalog.md#o12) · [O13](catalog.md#o13) · [O14](catalog.md#o14) · [O15](catalog.md#o15) · [O18](catalog.md#o18) · [O22](catalog.md#o22) · [O27](catalog.md#o27) | [O13](catalog.md#o13) · [O15](catalog.md#o15) | [P4](coverage.md#p4) · [P5](coverage.md#p5) | Нужны действия → [S29](processes.md#s29). Готовы результаты задач → [W18](processes.md#w18). Предел достигнут → итог [W25](processes.md#w25). Расход сверх лимита → пауза |
| <a name="s29"></a>**S29** Остановить, заменить или продолжить работы. Расширить предел текущего релиза может только владелец лично | [H1](catalog.md#h1) · [H6](catalog.md#h6) | [O2](catalog.md#o2) · [O4](catalog.md#o4) · [O12](catalog.md#o12) · [O13](catalog.md#o13) · [O14](catalog.md#o14) · [O19](catalog.md#o19) · [O21](catalog.md#o21) · [O23](catalog.md#o23) · [O27](catalog.md#o27) | [O4](catalog.md#o4) · [O13](catalog.md#o13) · [O15](catalog.md#o15) · [O23](catalog.md#o23) | [P1](coverage.md#p1) · [P4](coverage.md#p4) · [P5](coverage.md#p5) · [C3](coverage.md#c3) · [A2](coverage.md#a2) | Изменён предел → [W12](processes.md#w12) в существующем цикле. Продолжение → [W16](processes.md#w16). Новая цель → [W12](processes.md#w12). Отправленный эффект → [W20](processes.md#w20). Отмена → итог после сверки |

<a name="w15"></a>

## W15 — Подключить и вывести машину

[Цель Z7](README.md#z7) · Машина запрашивает сопряжение либо обслуживание.

Экраны [E16](interfaces.md#e16) · Обмен [X2](interfaces.md#x2) · [X6](interfaces.md#x6) · Примеры [AC24](coverage.md#ac24) · [AC33](coverage.md#ac33)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s30"></a>**S30** Создать запрос сопряжения и показать идентичность машины | [H11](catalog.md#h11) · [H9](catalog.md#h9) · [H10](catalog.md#h10) | [O1](catalog.md#o1) · [O16](catalog.md#o16) | [O16](catalog.md#o16) | [F1](coverage.md#f1) · [A4](coverage.md#a4) | Выдан запрос → [S31](processes.md#s31). Клон → карантин. Просрочка → закрыть запрос |
| <a name="s31"></a>**S31** Подтвердить привязку, проверить профиль или изменить допуск | [H1](catalog.md#h1) · [H5](catalog.md#h5) | [O2](catalog.md#o2) · [O4](catalog.md#o4) · [O16](catalog.md#o16) · [O19](catalog.md#o19) | [O4](catalog.md#o4) · [O16](catalog.md#o16) · [O23](catalog.md#o23) | [F1](coverage.md#f1) · [F2](coverage.md#f2) · [F5](coverage.md#f5) · [A2](coverage.md#a2) | Проверено → [W16](processes.md#w16). Не пройдена проба → ограничение. Вывод → дождаться очистки. Отзыв → [W27](processes.md#w27) |

<a name="w16"></a>

## W16 — Проверить покрытие и назначить работу

[Как сравнить размещения, подтвердить совместный старт и посчитать попытки](../delivery/dispatch.md)

[Цель Z7](README.md#z7) · Появились требования задания или изменился ресурс.

Экраны [E17](interfaces.md#e17) · Обмен [X7](interfaces.md#x7) · Примеры [AC25](coverage.md#ac25) · [AC26](coverage.md#ac26) · [AC27](coverage.md#ac27) · [AC50](coverage.md#ac50)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s32"></a>**S32** Оценить весь план или служебное задание, включая одновременные требования | [H6](catalog.md#h6) | [O13](catalog.md#o13) · [O14](catalog.md#o14) · [O15](catalog.md#o15) · [O16](catalog.md#o16) · [O17](catalog.md#o17) · [O19](catalog.md#o19) · [O27](catalog.md#o27) | [O30](catalog.md#o30) | [F2](coverage.md#f2) · [F3](coverage.md#f3) · [P3](coverage.md#p3) | Для проекта плана вернуть расчёт в [S27](processes.md#s27). Готовые задачи принятого плана или допустимые служебные задания → [S33](processes.md#s33). Дефициты показать через [W25](processes.md#w25) и пересчитать при изменении условий |
| <a name="s33"></a>**S33** Выбрать допущенного исполнителя и закрепить весь набор ресурсов | [H6](catalog.md#h6) | [O13](catalog.md#o13) · [O14](catalog.md#o14) · [O15](catalog.md#o15) · [O16](catalog.md#o16) · [O17](catalog.md#o17) · [O19](catalog.md#o19) · [O27](catalog.md#o27) · [O30](catalog.md#o30) | [O15](catalog.md#o15) · [O17](catalog.md#o17) · [O18](catalog.md#o18) · [O27](catalog.md#o27) | [F4](coverage.md#f4) · [C1](coverage.md#c1) · [I3](coverage.md#i3) | Полный резерв → [W17](processes.md#w17). Гонка или неполный резерв → ожидать без частичного удержания |

<a name="w17"></a>

## W17 — Выполнить попытку и вернуть ресурсы

[Цель Z7](README.md#z7) · Исполнитель получил предложение.

Экраны [E17](interfaces.md#e17) · Обмен [X7](interfaces.md#x7) · [X8](interfaces.md#x8) · Примеры [AC28](coverage.md#ac28) · [AC29](coverage.md#ac29) · [AC30](coverage.md#ac30) · [AC32](coverage.md#ac32)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s34"></a>**S34** Подтвердить попытку и запросить только её входы | [H9](catalog.md#h9) · [H10](catalog.md#h10) · [H8](catalog.md#h8) | [O16](catalog.md#o16) · [O17](catalog.md#o17) · [O18](catalog.md#o18) | [O17](catalog.md#o17) · [O18](catalog.md#o18) · [O27](catalog.md#o27) | [F4](coverage.md#f4) · [F5](coverage.md#f5) · [A4](coverage.md#a4) | Подтверждено → [S35](processes.md#s35). Таймаут предложения → снять предложение. Потеря ответа → сверить назначение |
| <a name="s35"></a>**S35** Проверить поколение и выполнить разрешённую операцию | [H12](catalog.md#h12) · [H9](catalog.md#h9) · [H10](catalog.md#h10) · [H8](catalog.md#h8) | [O13](catalog.md#o13) · [O15](catalog.md#o15) · [O16](catalog.md#o16) · [O17](catalog.md#o17) · [O18](catalog.md#o18) · [O19](catalog.md#o19) · [O20](catalog.md#o20) · [O29](catalog.md#o29) | [O18](catalog.md#o18) · [O29](catalog.md#o29) | [A4](coverage.md#a4) · [F4](coverage.md#f4) · [P4](coverage.md#p4) | Результат или отказ → [S36](processes.md#s36). При потере продления остановить действия. Внешняя неопределённость → [W20](processes.md#w20) |
| <a name="s36"></a>**S36** Принять квитанцию, закрыть права и подтвердить очистку | [H5](catalog.md#h5) · [H9](catalog.md#h9) · [H10](catalog.md#h10) · [H8](catalog.md#h8) | [O15](catalog.md#o15) · [O16](catalog.md#o16) · [O17](catalog.md#o17) · [O18](catalog.md#o18) · [O29](catalog.md#o29) | [O15](catalog.md#o15) · [O17](catalog.md#o17) · [O18](catalog.md#o18) · [O23](catalog.md#o23) · [O29](catalog.md#o29) | [F4](coverage.md#f4) · [F5](coverage.md#f5) · [C2](coverage.md#c2) · [P4](coverage.md#p4) | Вернуть результат заказавшему шагу, для задачи → [W14](processes.md#w14). Старый ответ не завершает новую попытку. Не доказана очистка → изоляция места |

<a name="w18"></a>

## W18 — Собрать и проверить результат

[Цель Z8](README.md#z8) · Пришли результаты задач или исправления.

Экраны [E18](interfaces.md#e18) · Примеры [AC34](coverage.md#ac34) · [AC35](coverage.md#ac35) · [AC41](coverage.md#ac41) · [AC52](coverage.md#ac52)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s37"></a>**S37** Сверить частичные результаты и объединить точные входы | [H8](catalog.md#h8) · [H9](catalog.md#h9) | [O14](catalog.md#o14) · [O15](catalog.md#o15) · [O18](catalog.md#o18) · [O22](catalog.md#o22) | [O20](catalog.md#o20) | [D1](coverage.md#d1) · [D2](coverage.md#d2) | Собрано → [S38](processes.md#s38). Пересечение изменений → [W14](processes.md#w14). Неизвестное происхождение → карантин |
| <a name="s38"></a>**S38** Проверить целый пакет в изолированной среде | [H8](catalog.md#h8) | [O15](catalog.md#o15) · [O20](catalog.md#o20) · [O22](catalog.md#o22) | [O22](catalog.md#o22) | [D2](coverage.md#d2) · [D4](coverage.md#d4) | Успех до предела → [W25](processes.md#w25). Разрешено продолжать → [W19](processes.md#w19). Дефект → [W14](processes.md#w14). Нет наблюдений → ожидание |

<a name="w19"></a>

## W19 — Доставить в рабочую среду

[Цель Z8](README.md#z8) · Есть проверенный пакет и разрешённая цель.

Экраны [E18](interfaces.md#e18) · Обмен [X8](interfaces.md#x8) · [X9](interfaces.md#x9) · [X10](interfaces.md#x10) · Примеры [AC33](coverage.md#ac33) · [AC36](coverage.md#ac36) · [AC37](coverage.md#ac37) · [AC38](coverage.md#ac38) · [AC40](coverage.md#ac40) · [AC41](coverage.md#ac41) · [AC50](coverage.md#ac50) · [AC51](coverage.md#ac51)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s39"></a>**S39** Сверить версию цели, окно, полномочия и запас на восстановление | [H6](catalog.md#h6) | [O12](catalog.md#o12) · [O13](catalog.md#o13) · [O14](catalog.md#o14) · [O17](catalog.md#o17) · [O18](catalog.md#o18) · [O19](catalog.md#o19) · [O20](catalog.md#o20) · [O21](catalog.md#o21) · [O22](catalog.md#o22) · [O27](catalog.md#o27) · [O30](catalog.md#o30) | [O21](catalog.md#o21) | [D1](coverage.md#d1) · [D3](coverage.md#d3) · [F3](coverage.md#f3) | Допущено → [S40](processes.md#s40). Для возврата проверить отдельное разрешение [S43](processes.md#s43). Расхождение → [W20](processes.md#w20). Иное препятствие → [W25](processes.md#w25) без изменения среды |
| <a name="s40"></a>**S40** Передать намерение и проверенный пакет в указанную цель | [H10](catalog.md#h10) · [H12](catalog.md#h12) · [H14](catalog.md#h14) | [O18](catalog.md#o18) · [O19](catalog.md#o19) · [O20](catalog.md#o20) · [O21](catalog.md#o21) · [O29](catalog.md#o29) | [O21](catalog.md#o21) | [D3](coverage.md#d3) · [D5](coverage.md#d5) · [A4](coverage.md#a4) | Известный эффект → [S41](processes.md#s41). Неясный либо частичный → [W20](processes.md#w20). Запрет до отправки → остановить |
| <a name="s41"></a>**S41** Независимо прочитать результат и выдержать период наблюдения | [H8](catalog.md#h8) · [H14](catalog.md#h14) | [O19](catalog.md#o19) · [O20](catalog.md#o20) · [O21](catalog.md#o21) | [O22](catalog.md#o22) | [D2](coverage.md#d2) · [D4](coverage.md#d4) | Успех → [W25](processes.md#w25). Данных мало → ждать до предела политики. Регрессия либо истечение окна → [W20](processes.md#w20) |

<a name="w20"></a>

## W20 — Сверить или восстановить среду

[Переход между частями поставки и отдельное право на возврат](../delivery/transitions.md)

[Цель Z8](README.md#z8) · Ответ потерян, обнаружено расхождение либо регрессия.

Экраны [E18](interfaces.md#e18) · Обмен [X9](interfaces.md#x9) · [X10](interfaces.md#x10) · Примеры [AC31](coverage.md#ac31) · [AC38](coverage.md#ac38) · [AC39](coverage.md#ac39) · [AC40](coverage.md#ac40) · [AC51](coverage.md#ac51) · [AC56](coverage.md#ac56)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s42"></a>**S42** Сверить конкретную операцию и реальную версию цели | [H8](catalog.md#h8) · [H14](catalog.md#h14) | [O19](catalog.md#o19) · [O20](catalog.md#o20) · [O21](catalog.md#o21) · [O22](catalog.md#o22) | [O21](catalog.md#o21) · [O22](catalog.md#o22) | [D4](coverage.md#d4) · [D5](coverage.md#d5) | Доказан эффект → [S41](processes.md#s41). Если доказаны отсутствие эффекта и невозможность позднего применения, повтор того же намерения возможен после нового допуска [W19](processes.md#w19). Нужен возврат → [S43](processes.md#s43). Неизвестно → удерживать блокировку |
| <a name="s43"></a>**S43** Разрешить отдельное восстановление и снова наблюдать результат | [H6](catalog.md#h6) · [H10](catalog.md#h10) · [H8](catalog.md#h8) | [O13](catalog.md#o13) · [O19](catalog.md#o19) · [O20](catalog.md#o20) · [O21](catalog.md#o21) · [O22](catalog.md#o22) | [O21](catalog.md#o21) · [O22](catalog.md#o22) | [D3](coverage.md#d3) · [D5](coverage.md#d5) · [P5](coverage.md#p5) | Разрешено политикой и безопасно → отдельная операция через [W19](processes.md#w19) с прежним пакетом. Неудача возврата или запрет → удерживать цель и уведомить через [W25](processes.md#w25) |

<a name="w21"></a>

## W21 — Запустить и обновить установку

[Цель Z9](README.md#z9) · Первый запуск, обновление либо проверка переносимости.

Экраны [E19](interfaces.md#e19) · Примеры [AC42](coverage.md#ac42) · [AC48](coverage.md#ac48)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s44"></a>**S44** Проверить зависимости, адрес установки, формат данных и изоляцию | [H11](catalog.md#h11) | [O1](catalog.md#o1) · [O25](catalog.md#o25) | [O23](catalog.md#o23) | [I1](coverage.md#i1) · [C4](coverage.md#c4) · [L1](coverage.md#l1) · [L2](coverage.md#l2) | Совместимо → [S45](processes.md#s45). Иначе диагностика до смены состояния |
| <a name="s45"></a>**S45** Провести одноразовую инициализацию с первым владельцем либо проверить обновление | [H11](catalog.md#h11) · [H1](catalog.md#h1) | [O1](catalog.md#o1) · [O2](catalog.md#o2) · [O3](catalog.md#o3) · [O25](catalog.md#o25) | [O3](catalog.md#o3) · [O23](catalog.md#o23) | [I1](coverage.md#i1) · [L3](coverage.md#l3) · [L4](coverage.md#l4) · [A1](coverage.md#a1) | Первое подтверждение закрывает инициализацию → [W1](processes.md#w1). Участие в проекте оформляется отдельно. Обновление сохраняет историю. Сбой → [W23](processes.md#w23) |

<a name="w22"></a>

## W22 — Перенести проект

[Цель Z9](README.md#z9) · Подготовлена выгрузка либо выбран пакет импорта.

Экраны [E20](interfaces.md#e20) · Обмен [X11](interfaces.md#x11) · Примеры [AC43](coverage.md#ac43)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s46"></a>**S46** Подтвердить выгрузку выбранных материалов и проверить исключения | [H1](catalog.md#h1) | [O4](catalog.md#o4) · [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O8](catalog.md#o8) · [O10](catalog.md#o10) · [O11](catalog.md#o11) · [O12](catalog.md#o12) · [O22](catalog.md#o22) | [O24](catalog.md#o24) · [O23](catalog.md#o23) | [I2](coverage.md#i2) · [A2](coverage.md#a2) · [C4](coverage.md#c4) | Пакет доступен для переноса → [S47](processes.md#s47) на принимающей стороне. Ошибка → прекратить без частичного экспорта |
| <a name="s47"></a>**S47** Проверить формат, ссылки и назначение, восстановить историю без полномочий | [H1](catalog.md#h1) · [H5](catalog.md#h5) | [O1](catalog.md#o1) · [O12](catalog.md#o12) · [O24](catalog.md#o24) | [O5](catalog.md#o5) · [O6](catalog.md#o6) · [O7](catalog.md#o7) · [O8](catalog.md#o8) · [O9](catalog.md#o9) · [O10](catalog.md#o10) · [O11](catalog.md#o11) · [O12](catalog.md#o12) · [O23](catalog.md#o23) | [I2](coverage.md#i2) · [C4](coverage.md#c4) · [RL3](coverage.md#rl3) | Пусто → [W8](processes.md#w8) и личное принятие первой локальной базы по [I2](coverage.md#i2). Занято → предложение через [W5](processes.md#w5). Повтор → прежний результат. Ошибка → ничего не внесено |

<a name="w23"></a>

## W23 — Восстановить установку после аварии

[Цель Z9](README.md#z9) · Потеря состояния или плановая проверка восстановления.

Экраны [E19](interfaces.md#e19) · Примеры [AC46](coverage.md#ac46)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s48"></a>**S48** Выбрать проверенную копию и закрыть выдачу новых работ | [H11](catalog.md#h11) | [O25](catalog.md#o25) · [O23](catalog.md#o23) | [O25](catalog.md#o25) | [I4](coverage.md#i4) · [L3](coverage.md#l3) | Целая копия → [S49](processes.md#s49). Иначе остаться в режиме восстановления |
| <a name="s49"></a>**S49** Сверить удаления, доступ, утраченные разрешения и внешние эффекты | [H11](catalog.md#h11) · [H5](catalog.md#h5) | [O1](catalog.md#o1) · [O3](catalog.md#o3) · [O18](catalog.md#o18) · [O21](catalog.md#o21) · [O25](catalog.md#o25) · [O27](catalog.md#o27) | [O3](catalog.md#o3) · [O16](catalog.md#o16) · [O18](catalog.md#o18) · [O23](catalog.md#o23) · [O29](catalog.md#o29) | [I4](coverage.md#i4) · [C3](coverage.md#c3) · [D5](coverage.md#d5) | При подтверждении возобновить безопасные действия. Неясные цели остаются заблокированы до [W20](processes.md#w20) |

<a name="w24"></a>

## W24 — Подключить облачную услугу и учесть расход

[Смена плательщика, два запроса на последний остаток и закрытие проекта](../platform/continuity.md)

[Цель Z10](README.md#z10) · Изменение тарифа, платное действие или уведомление о расчёте.

Экраны [E21](interfaces.md#e21) · Обмен [X12](interfaces.md#x12) · Примеры [AC32](coverage.md#ac32) · [AC44](coverage.md#ac44) · [AC45](coverage.md#ac45)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s50"></a>**S50** Согласовать цену, срок и источник оплаты либо сверить продление | [H1](catalog.md#h1) · [H13](catalog.md#h13) | [O1](catalog.md#o1) · [O26](catalog.md#o26) | [O26](catalog.md#o26) · [O23](catalog.md#o23) | [I3](coverage.md#i3) · [A1](coverage.md#a1) | Услуга доступна → [S51](processes.md#s51) по факту расхода. Истечение → чтение и экспорт до срока. Оплата не меняет роль |
| <a name="s51"></a>**S51** Сопоставить резерв с подтверждённым потреблением | [H5](catalog.md#h5) · [H13](catalog.md#h13) | [O13](catalog.md#o13) · [O18](catalog.md#o18) · [O26](catalog.md#o26) · [O27](catalog.md#o27) | [O27](catalog.md#o27) | [I3](coverage.md#i3) · [C1](coverage.md#c1) · [C2](coverage.md#c2) | Достаточно → резерв или однократный расчёт. Недостаток → пауза. Неясно → удерживать сумму до сверки |

<a name="w25"></a>

## W25 — Показать состояние и оповестить

[Цель Z9](README.md#z9) · Смена факта, ожидание, ошибка или запрос статуса.

Экраны [E3](interfaces.md#e3) · [E14](interfaces.md#e14) · [E17](interfaces.md#e17) · [E18](interfaces.md#e18) · [E22](interfaces.md#e22) · Обмен [X13](interfaces.md#x13) · Примеры [AC25](coverage.md#ac25) · [AC47](coverage.md#ac47)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s52"></a>**S52** Сопоставить цель, состояние, дефициты и права читателя | [H5](catalog.md#h5) | [O2](catalog.md#o2) · [O12](catalog.md#o12) · [O13](catalog.md#o13) · [O15](catalog.md#o15) · [O18](catalog.md#o18) · [O21](catalog.md#o21) · [O22](catalog.md#o22) · [O27](catalog.md#o27) · [O30](catalog.md#o30) | [O28](catalog.md#o28) | [I5](coverage.md#i5) · [D4](coverage.md#d4) · [F3](coverage.md#f3) · [L3](coverage.md#l3) | Обновить причину и время → [S53](processes.md#s53). При отсутствии факта показать неизвестность. Внешнее сообщение только по отдельному выбору |
| <a name="s53"></a>**S53** Открыть основание статуса или перейти к допустимому действию | [H1](catalog.md#h1) · [H2](catalog.md#h2) · [H3](catalog.md#h3) · [H11](catalog.md#h11) | [O2](catalog.md#o2) · [O23](catalog.md#o23) · [O28](catalog.md#o28) | — | [I5](coverage.md#i5) · [A5](coverage.md#a5) · [U3](coverage.md#u3) | Показать разрешённые детали. Без доступа отказать. Для уточнения правила открыть [W7](processes.md#w7) |

<a name="w26"></a>

## W26 — Архивировать или удалить проект

[Цель Z9](README.md#z9) · Запрос владельца либо конец периода выгрузки.

Экраны [E23](interfaces.md#e23) · Обмен [X2](interfaces.md#x2) · Примеры [AC46](coverage.md#ac46) · [AC56](coverage.md#ac56)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s54"></a>**S54** Оформить архив, выход из него или запрос удаления, остановить работы при закрытии и предложить выгрузку | [H1](catalog.md#h1) · [H5](catalog.md#h5) | [O1](catalog.md#o1) · [O4](catalog.md#o4) · [O13](catalog.md#o13) · [O21](catalog.md#o21) · [O26](catalog.md#o26) | [O1](catalog.md#o1) · [O13](catalog.md#o13) · [O23](catalog.md#o23) | [I3](coverage.md#i3) · [I4](coverage.md#i4) · [A2](coverage.md#a2) | Архив можно открыть снова. Для удаления после сверки → [S55](processes.md#s55). Открытый эффект → [W20](processes.md#w20) |
| <a name="s55"></a>**S55** Учесть срок восстановления и журнал исключения из копий | [H5](catalog.md#h5) | [O1](catalog.md#o1) · [O23](catalog.md#o23) · [O25](catalog.md#o25) · [O26](catalog.md#o26) | [O1](catalog.md#o1) · [O23](catalog.md#o23) · [O25](catalog.md#o25) | [I4](coverage.md#i4) | До срока разрешить восстановление с правами. После срока очистить и исключить повторное открытие |

<a name="w27"></a>

## W27 — Локализовать нарушение доверия

[Цель Z1](README.md#z1) · Сообщение о компрометации машины, результата или подключения.

Экраны [E24](interfaces.md#e24) · Обмен [X6](interfaces.md#x6) · [X8](interfaces.md#x8) · [X10](interfaces.md#x10) · Примеры [AC29](coverage.md#ac29) · [AC30](coverage.md#ac30)

| Шаг | Действуют | Читает | Меняет | Основания | Исход и продолжение |
| --- | --- | --- | --- | --- | --- |
| <a name="s56"></a>**S56** Остановить допуск, активные попытки и новые права | [H1](catalog.md#h1) · [H5](catalog.md#h5) | [O3](catalog.md#o3) · [O16](catalog.md#o16) · [O18](catalog.md#o18) · [O29](catalog.md#o29) | [O3](catalog.md#o3) · [O16](catalog.md#o16) · [O18](catalog.md#o18) · [O23](catalog.md#o23) · [O29](catalog.md#o29) | [A4](coverage.md#a4) · [A5](coverage.md#a5) · [F5](coverage.md#f5) | Карантин и сверка → [S57](processes.md#s57). При недоступном внешнем отзыве блокировать цель |
| <a name="s57"></a>**S57** Перепроверить результаты и изоляцию после замены доступа | [H11](catalog.md#h11) · [H8](catalog.md#h8) | [O16](catalog.md#o16) · [O20](catalog.md#o20) · [O21](catalog.md#o21) · [O22](catalog.md#o22) · [O23](catalog.md#o23) | [O22](catalog.md#o22) · [O23](catalog.md#o23) | [A5](coverage.md#a5) · [D5](coverage.md#d5) | После подтверждения новое сопряжение [W15](processes.md#w15) или решение [W2](processes.md#w2). До этого выдача закрыта |
