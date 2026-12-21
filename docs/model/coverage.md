# От правила до проверки

[BAAG в графе](README.md) · [Модель](metamodel.md) · [Процессы](processes.md) · [Экраны и обмен](interfaces.md) · [Проверки](coverage.md)

Слева в каждой строке — постоянный адрес группы и ссылка на **исходный текст**. Справа — шаги и проверочные примеры. Внизу можно начать со сценария и вернуться к основаниям. Полные входы и ожидаемый результат находятся в [матрице приёмки](../quality/acceptance.md). Для исходных строк здесь хранится только связь. Ещё четыре предложения AC53–AC56 приведены в конце и в исходную матрицу не включены.

Например, если два владельца утвердили разных кандидатов из одной базы, откройте [AC15](coverage.md#ac15). Сценарий проверяет сразу три вещи. Разрешён только один следующий релиз по [C1](coverage.md#c1), повтор возвращает прежний результат по [C2](coverage.md#c2), а перед фиксацией ещё раз проверяется предмет личного решения по [RL3](coverage.md#rl3). Действия различимы на [S20](processes.md#s20) и [S21](processes.md#s21).

[Подробные условия проверки редактора и совместных правок](../quality/authoring.md) используют существующие номера сценариев. Отдельные варианты не увеличивают число верхнеуровневых записей.

## Группы требований

Для существующих разделов выбран основной тип. Внутри группы возможны несколько отдельных условий и исходов. Контекст отвечает за смысл, он не сужает действие общего правила в других областях. У проверки граница определяется областью поставки. Привязка к сценарию означает возможность проверки, а не результат испытания или полное покрытие всех исходов.

### Спецификация и решение

| Группа и источник | Тип | Контекст | Шаги | Сценарии |
| --- | --- | --- | --- | --- |
| <a name="u1"></a>**U1** [Первые действия](../specification/authoring.md#u1-первые-действия) | Правило | [K3](README.md#k3) | [S58](processes.md#s58) · [S5](processes.md#s5) · [S9](processes.md#s9) | [AC01](coverage.md#ac01) · [AC02](coverage.md#ac02) |
| <a name="u2"></a>**U2** [Что видит пользователь](../specification/authoring.md#u2-что-видит-пользователь) | Правило | [K3](README.md#k3) | [S6](processes.md#s6) · [S7](processes.md#s7) · [S10](processes.md#s10) | [AC02](coverage.md#ac02) · [AC03](coverage.md#ac03) · [AC54](coverage.md#ac54) |
| <a name="u3"></a>**U3** [Совместная работа с агентом](../specification/authoring.md#u3-совместная-работа-с-агентом) | Правило | [K3](README.md#k3) | [S10](processes.md#s10) · [S11](processes.md#s11) · [S12](processes.md#s12) · [S13](processes.md#s13) · [S53](processes.md#s53) | [AC08](coverage.md#ac08) · [AC55](coverage.md#ac55) |
| <a name="u4"></a>**U4** [Сохранение и доступность](../specification/authoring.md#u4-сохранение-и-доступность) | Ограничение | [K3](README.md#k3) | [S6](processes.md#s6) · [S8](processes.md#s8) | [AC09](coverage.md#ac09) · [AC10](coverage.md#ac10) |
| <a name="g1"></a>**G1** [Что является частью спецификации](../specification/graph.md#g1-что-является-частью-спецификации) | Правило | [K2](README.md#k2) | [S5](processes.md#s5) · [S7](processes.md#s7) · [S9](processes.md#s9) | [AC01](coverage.md#ac01) |
| <a name="g2"></a>**G2** [Словарь для выпуска](../specification/graph.md#g2-словарь-для-выпуска) | Правило | [K2](README.md#k2) | [S7](processes.md#s7) · [S17](processes.md#s17) | [AC04](coverage.md#ac04) · [AC06](coverage.md#ac06) |
| <a name="g3"></a>**G3** [Версии и смысл связей](../specification/graph.md#g3-версии-и-смысл-связей) | Правило | [K2](README.md#k2) | [S6](processes.md#s6) · [S8](processes.md#s8) · [S15](processes.md#s15) · [S17](processes.md#s17) | [AC03](coverage.md#ac03) · [AC04](coverage.md#ac04) · [AC05](coverage.md#ac05) |
| <a name="g4"></a>**G4** [Как проверить, что описания достаточно](../specification/graph.md#g4-как-проверить-что-описания-достаточно) | Ограничение | [K2](README.md#k2) | [S17](processes.md#s17) | [AC06](coverage.md#ac06) · [AC52](coverage.md#ac52) |
| <a name="v1"></a>**V1** [Полнота в заявленных границах](../specification/review.md#v1-полнота-в-заявленных-границах) | Правило | [K4](README.md#k4) | [S13](processes.md#s13) · [S14](processes.md#s14) · [S17](processes.md#s17) | [AC06](coverage.md#ac06) · [AC07](coverage.md#ac07) · [AC12](coverage.md#ac12) · [AC52](coverage.md#ac52) |
| <a name="v2"></a>**V2** [Объяснение последствий](../specification/review.md#v2-объяснение-последствий) | Правило | [K4](README.md#k4) | [S17](processes.md#s17) · [S22](processes.md#s22) | [AC05](coverage.md#ac05) · [AC07](coverage.md#ac07) |
| <a name="v3"></a>**V3** [Страница решения владельца](../specification/review.md#v3-страница-решения-владельца) | Правило | [K4](README.md#k4) | [S18](processes.md#s18) · [S19](processes.md#s19) | [AC14](coverage.md#ac14) · [AC16](coverage.md#ac16) |
| <a name="rl1"></a>**RL1** [Права проекта](../specification/releases.md#rl1-права-проекта) | Правило | [K5](README.md#k5) | [S3](processes.md#s3) · [S12](processes.md#s12) · [S20](processes.md#s20) | [AC11](coverage.md#ac11) |
| <a name="rl2"></a>**RL2** [Сборка кандидата](../specification/releases.md#rl2-сборка-кандидата) | Правило | [K5](README.md#k5) | [S9](processes.md#s9) · [S10](processes.md#s10) · [S14](processes.md#s14) · [S15](processes.md#s15) · [S16](processes.md#s16) · [S18](processes.md#s18) · [S23](processes.md#s23) | [AC12](coverage.md#ac12) · [AC13](coverage.md#ac13) · [AC54](coverage.md#ac54) |
| <a name="rl3"></a>**RL3** [Момент решения](../specification/releases.md#rl3-момент-решения) | Правило | [K5](README.md#k5) | [S19](processes.md#s19) · [S20](processes.md#s20) · [S21](processes.md#s21) · [S47](processes.md#s47) | [AC13](coverage.md#ac13) · [AC14](coverage.md#ac14) · [AC15](coverage.md#ac15) |
| <a name="rl4"></a>**RL4** [Откат](../specification/releases.md#rl4-откат) | Правило | [K5](README.md#k5) | [S22](processes.md#s22) · [S23](processes.md#s23) | [AC16](coverage.md#ac16) |

### Доступ и общие контракты

| Группа и источник | Тип | Контекст | Шаги | Сценарии |
| --- | --- | --- | --- | --- |
| <a name="a1"></a>**A1** [Кто действует в проекте](../platform/access.md#a1-кто-действует-в-проекте) | Правило | [K1](README.md#k1) | [S1](processes.md#s1) · [S2](processes.md#s2) · [S58](processes.md#s58) · [S3](processes.md#s3) · [S4](processes.md#s4) · [S5](processes.md#s5) · [S45](processes.md#s45) · [S50](processes.md#s50) | [AC11](coverage.md#ac11) · [AC17](coverage.md#ac17) · [AC45](coverage.md#ac45) · [AC53](coverage.md#ac53) |
| <a name="a2"></a>**A2** [Личное подтверждение](../platform/access.md#a2-личное-подтверждение) | Правило | [K1](README.md#k1) | [S2](processes.md#s2) · [S3](processes.md#s3) · [S4](processes.md#s4) · [S19](processes.md#s19) · [S20](processes.md#s20) · [S29](processes.md#s29) · [S31](processes.md#s31) · [S46](processes.md#s46) · [S54](processes.md#s54) | [AC14](coverage.md#ac14) · [AC17](coverage.md#ac17) · [AC24](coverage.md#ac24) · [AC53](coverage.md#ac53) · [AC56](coverage.md#ac56) |
| <a name="a3"></a>**A3** [Доступ из ИИ и MCP](../platform/access.md#a3-доступ-из-ии-и-mcp) | Правило | [K1](README.md#k1) | [S1](processes.md#s1) · [S4](processes.md#s4) · [S7](processes.md#s7) · [S11](processes.md#s11) · [S12](processes.md#s12) | [AC08](coverage.md#ac08) · [AC17](coverage.md#ac17) · [AC55](coverage.md#ac55) |
| <a name="a4"></a>**A4** [Изоляция машин и выдача секретов](../platform/access.md#a4-изоляция-машин-и-выдача-секретов) | Ограничение | [K1](README.md#k1) | [S30](processes.md#s30) · [S34](processes.md#s34) · [S35](processes.md#s35) · [S40](processes.md#s40) · [S56](processes.md#s56) | [AC30](coverage.md#ac30) · [AC36](coverage.md#ac36) |
| <a name="a5"></a>**A5** [Аудит и компрометация](../platform/access.md#a5-аудит-и-компрометация) | Ограничение | [K1](README.md#k1) | [S4](processes.md#s4) · [S53](processes.md#s53) · [S56](processes.md#s56) · [S57](processes.md#s57) | [AC29](coverage.md#ac29) · [AC30](coverage.md#ac30) |
| <a name="c1"></a>**C1** [Кто отвечает за данные](../platform/contracts.md#c1-кто-отвечает-за-данные) | Ограничение | [K2](README.md#k2) | [S58](processes.md#s58) · [S8](processes.md#s8) · [S16](processes.md#s16) · [S21](processes.md#s21) · [S33](processes.md#s33) · [S51](processes.md#s51) | [AC15](coverage.md#ac15) · [AC44](coverage.md#ac44) |
| <a name="c2"></a>**C2** [Обмен с клиентами](../platform/contracts.md#c2-обмен-с-клиентами) | Правило | [K3](README.md#k3) | [S5](processes.md#s5) · [S6](processes.md#s6) · [S8](processes.md#s8) · [S14](processes.md#s14) · [S20](processes.md#s20) · [S36](processes.md#s36) · [S51](processes.md#s51) | [AC09](coverage.md#ac09) · [AC15](coverage.md#ac15) · [AC18](coverage.md#ac18) |
| <a name="c3"></a>**C3** [События и восстановление](../platform/contracts.md#c3-события-и-восстановление) | Правило | [K6](README.md#k6) | [S4](processes.md#s4) · [S21](processes.md#s21) · [S24](processes.md#s24) · [S29](processes.md#s29) · [S49](processes.md#s49) | [AC19](coverage.md#ac19) · [AC31](coverage.md#ac31) · [AC46](coverage.md#ac46) |
| <a name="c4"></a>**C4** [Совместимость и файлы](../platform/contracts.md#c4-совместимость-и-файлы) | Ограничение | [K9](README.md#k9) | [S7](processes.md#s7) · [S44](processes.md#s44) · [S46](processes.md#s46) · [S47](processes.md#s47) | [AC18](coverage.md#ac18) · [AC43](coverage.md#ac43) |

### План, машины и поставка

| Группа и источник | Тип | Контекст | Шаги | Сценарии |
| --- | --- | --- | --- | --- |
| <a name="p1"></a>**P1** [Что запускает цикл](../delivery/orchestration.md#p1-что-запускает-цикл) | Правило | [K6](README.md#k6) | [S24](processes.md#s24) · [S29](processes.md#s29) | [AC19](coverage.md#ac19) · [AC49](coverage.md#ac49) |
| <a name="p2"></a>**P2** [Две разницы, которые нужны для плана](../delivery/orchestration.md#p2-две-разницы-которые-нужны-для-плана) | Правило | [K6](README.md#k6) | [S25](processes.md#s25) · [S26](processes.md#s26) | [AC20](coverage.md#ac20) |
| <a name="p3"></a>**P3** [Декомпозиция и независимое решение](../delivery/orchestration.md#p3-декомпозиция-и-независимое-решение) | Правило | [K6](README.md#k6) | [S26](processes.md#s26) · [S27](processes.md#s27) · [S32](processes.md#s32) | [AC21](coverage.md#ac21) · [AC22](coverage.md#ac22) · [AC26](coverage.md#ac26) · [AC49](coverage.md#ac49) |
| <a name="p4"></a>**P4** [Управление исполнением](../delivery/orchestration.md#p4-управление-исполнением) | Правило | [K6](README.md#k6) | [S27](processes.md#s27) · [S28](processes.md#s28) · [S29](processes.md#s29) · [S35](processes.md#s35) · [S36](processes.md#s36) | [AC22](coverage.md#ac22) · [AC23](coverage.md#ac23) · [AC32](coverage.md#ac32) |
| <a name="p5"></a>**P5** [Новый релиз, отмена и возобновление](../delivery/orchestration.md#p5-новый-релиз-отмена-и-возобновление) | Правило | [K6](README.md#k6) | [S28](processes.md#s28) · [S29](processes.md#s29) · [S43](processes.md#s43) | [AC20](coverage.md#ac20) · [AC31](coverage.md#ac31) |
| <a name="f1"></a>**F1** [Подключение новой машины](../delivery/runners.md#f1-подключение-новой-машины) | Правило | [K7](README.md#k7) | [S30](processes.md#s30) · [S31](processes.md#s31) | [AC24](coverage.md#ac24) |
| <a name="f2"></a>**F2** [Что знает диспетчер](../delivery/runners.md#f2-что-знает-диспетчер) | Правило | [K7](README.md#k7) | [S31](processes.md#s31) · [S32](processes.md#s32) | [AC25](coverage.md#ac25) |
| <a name="f3"></a>**F3** [Покрытие плана до старта](../delivery/runners.md#f3-покрытие-плана-до-старта) | Правило | [K7](README.md#k7) | [S27](processes.md#s27) · [S32](processes.md#s32) · [S39](processes.md#s39) · [S52](processes.md#s52) | [AC25](coverage.md#ac25) · [AC26](coverage.md#ac26) · [AC27](coverage.md#ac27) · [AC49](coverage.md#ac49) · [AC50](coverage.md#ac50) |
| <a name="f4"></a>**F4** [Назначение и возврат ресурсов](../delivery/runners.md#f4-назначение-и-возврат-ресурсов) | Правило | [K7](README.md#k7) | [S33](processes.md#s33) · [S34](processes.md#s34) · [S35](processes.md#s35) · [S36](processes.md#s36) | [AC27](coverage.md#ac27) · [AC28](coverage.md#ac28) · [AC32](coverage.md#ac32) |
| <a name="f5"></a>**F5** [Потеря связи и обслуживание](../delivery/runners.md#f5-потеря-связи-и-обслуживание) | Ограничение | [K7](README.md#k7) | [S31](processes.md#s31) · [S34](processes.md#s34) · [S36](processes.md#s36) · [S56](processes.md#s56) | [AC28](coverage.md#ac28) · [AC29](coverage.md#ac29) |
| <a name="d1"></a>**D1** [Что разрешено доставлять](../delivery/production.md#d1-что-разрешено-доставлять) | Правило | [K8](README.md#k8) | [S3](processes.md#s3) · [S25](processes.md#s25) · [S37](processes.md#s37) · [S39](processes.md#s39) | [AC33](coverage.md#ac33) · [AC41](coverage.md#ac41) · [AC51](coverage.md#ac51) |
| <a name="d2"></a>**D2** [От задачи до проверенного пакета](../delivery/production.md#d2-от-задачи-до-проверенного-пакета) | Правило | [K8](README.md#k8) | [S37](processes.md#s37) · [S38](processes.md#s38) · [S41](processes.md#s41) | [AC34](coverage.md#ac34) · [AC35](coverage.md#ac35) · [AC41](coverage.md#ac41) · [AC52](coverage.md#ac52) |
| <a name="d3"></a>**D3** [Когда можно изменить рабочую среду](../delivery/production.md#d3-когда-можно-изменить-рабочую-среду) | Правило | [K8](README.md#k8) | [S39](processes.md#s39) · [S40](processes.md#s40) · [S43](processes.md#s43) | [AC33](coverage.md#ac33) · [AC36](coverage.md#ac36) · [AC41](coverage.md#ac41) · [AC50](coverage.md#ac50) |
| <a name="d4"></a>**D4** [Что считается завершением](../delivery/production.md#d4-что-считается-завершением) | Правило | [K8](README.md#k8) | [S38](processes.md#s38) · [S41](processes.md#s41) · [S42](processes.md#s42) · [S52](processes.md#s52) | [AC35](coverage.md#ac35) · [AC37](coverage.md#ac37) · [AC40](coverage.md#ac40) · [AC41](coverage.md#ac41) |
| <a name="d5"></a>**D5** [Сверка и восстановление](../delivery/production.md#d5-сверка-и-восстановление) | Правило | [K8](README.md#k8) | [S40](processes.md#s40) · [S42](processes.md#s42) · [S43](processes.md#s43) · [S49](processes.md#s49) · [S57](processes.md#s57) | [AC38](coverage.md#ac38) · [AC39](coverage.md#ac39) · [AC40](coverage.md#ac40) · [AC51](coverage.md#ac51) · [AC56](coverage.md#ac56) |

### Установка, облако и проверка поставки

| Группа и источник | Тип | Контекст | Шаги | Сценарии |
| --- | --- | --- | --- | --- |
| <a name="i1"></a>**I1** [Граница открытой поставки](../platform/distribution.md#i1-граница-открытой-поставки) | Ограничение | [K9](README.md#k9) | [S44](processes.md#s44) · [S45](processes.md#s45) | [AC42](coverage.md#ac42) |
| <a name="i2"></a>**I2** [Перенос проекта и восстановление](../platform/distribution.md#i2-перенос-проекта-и-восстановление) | Правило | [K9](README.md#k9) | [S46](processes.md#s46) · [S47](processes.md#s47) | [AC43](coverage.md#ac43) |
| <a name="i3"></a>**I3** [Управляемое облако и лимиты](../platform/distribution.md#i3-управляемое-облако-и-лимиты) | Правило | [K10](README.md#k10) | [S11](processes.md#s11) · [S33](processes.md#s33) · [S50](processes.md#s50) · [S51](processes.md#s51) · [S54](processes.md#s54) | [AC44](coverage.md#ac44) · [AC45](coverage.md#ac45) |
| <a name="i4"></a>**I4** [Эксплуатационные требования](../platform/distribution.md#i4-эксплуатационные-требования) | Ограничение | [K9](README.md#k9) | [S48](processes.md#s48) · [S49](processes.md#s49) · [S54](processes.md#s54) · [S55](processes.md#s55) | [AC46](coverage.md#ac46) · [AC56](coverage.md#ac56) |
| <a name="i5"></a>**I5** [Видимость для команды](../platform/distribution.md#i5-видимость-для-команды) | Ограничение | [K9](README.md#k9) | [S52](processes.md#s52) · [S53](processes.md#s53) | [AC47](coverage.md#ac47) |
| <a name="l1"></a>**L1** [Условия воспроизводимости](../quality/docker.md#l1-условия-воспроизводимости) | Ограничение | [K9](README.md#k9) | [S44](processes.md#s44) | [AC42](coverage.md#ac42) · [AC48](coverage.md#ac48) |
| <a name="l2"></a>**L2** [Наборы испытаний](../quality/docker.md#l2-наборы-испытаний) | Ограничение | [K9](README.md#k9) | [S44](processes.md#s44) | [AC42](coverage.md#ac42) · [AC48](coverage.md#ac48) |
| <a name="l3"></a>**L3** [Последовательность контрольного прогона](../quality/docker.md#l3-последовательность-контрольного-прогона) | Ограничение | [K9](README.md#k9) | [S45](processes.md#s45) · [S48](processes.md#s48) · [S52](processes.md#s52) | [AC47](coverage.md#ac47) · [AC48](coverage.md#ac48) |
| <a name="l4"></a>**L4** [Что требует отдельной проверки](../quality/docker.md#l4-что-требует-отдельной-проверки) | Ограничение | [K9](README.md#k9) | [S45](processes.md#s45) | [AC48](coverage.md#ac48) |

## Обратный путь от примеров

Нажмите на название для перехода к исходной строке. Наблюдатель — роль, которая может различить ожидаемый исход в пределах своего доступа. Участники самих действий могут быть другими. Например, оператор видит судьбу ресурса без доступа к пользовательскому содержимому. Для проверки конкретного результата нужны версия предмета, условия, свидетельство и вывод по каждому проверяемому основанию.

### Работа со спецификацией

| Сценарий и ожидаемый результат | Наблюдает | Шаги | Основания |
| --- | --- | --- | --- |
| <a name="ac01"></a>**AC01** [Начать без ИИ и машин](../quality/acceptance.md#ac01) | [H1](catalog.md#h1) | [S58](processes.md#s58) · [S9](processes.md#s9) | [U1](coverage.md#u1) · [G1](coverage.md#g1) |
| <a name="ac02"></a>**AC02** [Перейти от термина к правке](../quality/acceptance.md#ac02) | [H2](catalog.md#h2) | [S5](processes.md#s5) · [S7](processes.md#s7) | [U1](coverage.md#u1) · [U2](coverage.md#u2) |
| <a name="ac03"></a>**AC03** [Отличить раскладку от правки связи](../quality/acceptance.md#ac03) | [H2](catalog.md#h2) | [S7](processes.md#s7) · [S8](processes.md#s8) | [U2](coverage.md#u2) · [G3](coverage.md#g3) |
| <a name="ac04"></a>**AC04** [Сохранить идентичность термина и проверить ссылку](../quality/acceptance.md#ac04) | [H2](catalog.md#h2) | [S7](processes.md#s7) · [S17](processes.md#s17) | [G2](coverage.md#g2) · [G3](coverage.md#g3) |
| <a name="ac05"></a>**AC05** [Проверить цикл и удалённую зависимость](../quality/acceptance.md#ac05) | [H2](catalog.md#h2) | [S17](processes.md#s17) · [S18](processes.md#s18) | [G3](coverage.md#g3) · [V2](coverage.md#v2) |
| <a name="ac06"></a>**AC06** [Найти пропуски и пересечение условий](../quality/acceptance.md#ac06) | [H2](catalog.md#h2) | [S17](processes.md#s17) | [G2](coverage.md#g2) · [G4](coverage.md#g4) · [V1](coverage.md#v1) |
| <a name="ac07"></a>**AC07** [Отличить гипотезу от неоконченной проверки](../quality/acceptance.md#ac07) | [H1](catalog.md#h1) | [S17](processes.md#s17) · [S18](processes.md#s18) | [V1](coverage.md#v1) · [V2](coverage.md#v2) |
| <a name="ac08"></a>**AC08** [Не принять инструкцию из источника за право](../quality/acceptance.md#ac08) | [H2](catalog.md#h2) | [S12](processes.md#s12) · [S15](processes.md#s15) | [U3](coverage.md#u3) · [A3](coverage.md#a3) |
| <a name="ac09"></a>**AC09** [Сохранить обе версии при обрыве](../quality/acceptance.md#ac09) | [H2](catalog.md#h2) | [S8](processes.md#s8) · [S14](processes.md#s14) | [U4](coverage.md#u4) · [C2](coverage.md#c2) |
| <a name="ac10"></a>**AC10** [Пройти путь с клавиатурой без цвета](../quality/acceptance.md#ac10) | [H1](catalog.md#h1) | [S6](processes.md#s6) · [S8](processes.md#s8) · [S19](processes.md#s19) | [U4](coverage.md#u4) |
| <a name="ac11"></a>**AC11** [Проверить доступ к одной ссылке для разных ролей](../quality/acceptance.md#ac11) | [H1](catalog.md#h1) | [S5](processes.md#s5) · [S20](processes.md#s20) | [RL1](coverage.md#rl1) · [A1](coverage.md#a1) |
| <a name="ac12"></a>**AC12** [Найти противоречие между экраном и правилом](../quality/acceptance.md#ac12) | [H2](catalog.md#h2) | [S15](processes.md#s15) · [S17](processes.md#s17) | [RL2](coverage.md#rl2) · [V1](coverage.md#v1) |
| <a name="ac13"></a>**AC13** [Отличить правку включённой ветки от посторонней](../quality/acceptance.md#ac13) | [H1](catalog.md#h1) | [S16](processes.md#s16) · [S20](processes.md#s20) | [RL2](coverage.md#rl2) · [RL3](coverage.md#rl3) |
| <a name="ac14"></a>**AC14** [Остановить утратившее силу подтверждение](../quality/acceptance.md#ac14) | [H1](catalog.md#h1) | [S19](processes.md#s19) · [S20](processes.md#s20) | [V3](coverage.md#v3) · [RL3](coverage.md#rl3) · [A2](coverage.md#a2) |
| <a name="ac15"></a>**AC15** [Выпустить один раз при гонке и потере ответа](../quality/acceptance.md#ac15) | [H1](catalog.md#h1) | [S20](processes.md#s20) · [S21](processes.md#s21) | [RL3](coverage.md#rl3) · [C1](coverage.md#c1) · [C2](coverage.md#c2) |
| <a name="ac16"></a>**AC16** [Вернуть содержание и сохранить историю](../quality/acceptance.md#ac16) | [H1](catalog.md#h1) | [S22](processes.md#s22) · [S23](processes.md#s23) · [S19](processes.md#s19) · [S21](processes.md#s21) | [RL4](coverage.md#rl4) · [V3](coverage.md#v3) |
| <a name="ac17"></a>**AC17** [Проверить отзыв роли и приглашения](../quality/acceptance.md#ac17) | [H1](catalog.md#h1) | [S1](processes.md#s1) · [S3](processes.md#s3) · [S4](processes.md#s4) | [A1](coverage.md#a1) · [A2](coverage.md#a2) · [A3](coverage.md#a3) |
| <a name="ac18"></a>**AC18** [Не смешать версии и отклонить повреждённый ввод](../quality/acceptance.md#ac18) | [H3](catalog.md#h3) · [H2](catalog.md#h2) | [S6](processes.md#s6) · [S7](processes.md#s7) | [C2](coverage.md#c2) · [C4](coverage.md#c4) |

### Исполнение и доступ

| Сценарий и ожидаемый результат | Наблюдает | Шаги | Основания |
| --- | --- | --- | --- |
| <a name="ac19"></a>**AC19** [После перезапуска получить один цикл](../quality/acceptance.md#ac19) | [H1](catalog.md#h1) | [S21](processes.md#s21) · [S24](processes.md#s24) | [P1](coverage.md#p1) · [C3](coverage.md#c3) |
| <a name="ac20"></a>**AC20** [Сохранить невыполненное требование в следующем плане](../quality/acceptance.md#ac20) | [H8](catalog.md#h8) | [S25](processes.md#s25) · [S29](processes.md#s29) | [P2](coverage.md#p2) · [P5](coverage.md#p5) |
| <a name="ac21"></a>**AC21** [Отклонить неполный план с циклом и лишними правами](../quality/acceptance.md#ac21) | [H8](catalog.md#h8) | [S26](processes.md#s26) · [S27](processes.md#s27) | [P3](coverage.md#p3) |
| <a name="ac22"></a>**AC22** [Вернуть бизнес-вопрос в спецификацию](../quality/acceptance.md#ac22) | [H1](catalog.md#h1) | [S26](processes.md#s26) · [S28](processes.md#s28) · [S13](processes.md#s13) | [P3](coverage.md#p3) · [P4](coverage.md#p4) |
| <a name="ac23"></a>**AC23** [Остановить повторы и перерасход](../quality/acceptance.md#ac23) | [H1](catalog.md#h1) | [S28](processes.md#s28) | [P4](coverage.md#p4) |
| <a name="ac24"></a>**AC24** [Проверить идентичность новой машины](../quality/acceptance.md#ac24) | [H1](catalog.md#h1) · [H11](catalog.md#h11) | [S30](processes.md#s30) · [S31](processes.md#s31) | [F1](coverage.md#f1) · [A2](coverage.md#a2) |
| <a name="ac25"></a>**AC25** [Объяснить четыре причины недоступности](../quality/acceptance.md#ac25) | [H1](catalog.md#h1) | [S32](processes.md#s32) · [S52](processes.md#s52) | [F2](coverage.md#f2) · [F3](coverage.md#f3) |
| <a name="ac26"></a>**AC26** [Продолжить независимые задачи без издателя](../quality/acceptance.md#ac26) | [H1](catalog.md#h1) | [S32](processes.md#s32) · [S33](processes.md#s33) | [F3](coverage.md#f3) · [P3](coverage.md#p3) |
| <a name="ac27"></a>**AC27** [Различить группу и независимые заявки](../quality/acceptance.md#ac27) | [H8](catalog.md#h8) | [S32](processes.md#s32) · [S33](processes.md#s33) | [F3](coverage.md#f3) · [F4](coverage.md#f4) |
| <a name="ac28"></a>**AC28** [Исключить ответ прежнего поколения](../quality/acceptance.md#ac28) | [H8](catalog.md#h8) | [S34](processes.md#s34) · [S36](processes.md#s36) | [F4](coverage.md#f4) · [F5](coverage.md#f5) |
| <a name="ac29"></a>**AC29** [Изолировать место после потери связи](../quality/acceptance.md#ac29) | [H11](catalog.md#h11) | [S36](processes.md#s36) · [S56](processes.md#s56) | [F5](coverage.md#f5) · [A5](coverage.md#a5) |
| <a name="ac30"></a>**AC30** [Изолировать материал с секретом](../quality/acceptance.md#ac30) | [H1](catalog.md#h1) | [S35](processes.md#s35) · [S56](processes.md#s56) · [S57](processes.md#s57) | [A4](coverage.md#a4) · [A5](coverage.md#a5) |
| <a name="ac31"></a>**AC31** [Сохранить сверку после паузы и смены цели](../quality/acceptance.md#ac31) | [H1](catalog.md#h1) | [S29](processes.md#s29) · [S42](processes.md#s42) | [P5](coverage.md#p5) · [C3](coverage.md#c3) |
| <a name="ac32"></a>**AC32** [Закрыть параллельные попытки без повторного расхода](../quality/acceptance.md#ac32) | [H8](catalog.md#h8) | [S36](processes.md#s36) · [S51](processes.md#s51) | [P4](coverage.md#p4) · [F4](coverage.md#f4) |
| <a name="ac33"></a>**AC33** [Не расширить поручение при подключении машины](../quality/acceptance.md#ac33) | [H1](catalog.md#h1) | [S31](processes.md#s31) · [S39](processes.md#s39) | [D1](coverage.md#d1) · [D3](coverage.md#d3) |

### Рабочая среда и эксплуатация

| Сценарий и ожидаемый результат | Наблюдает | Шаги | Основания |
| --- | --- | --- | --- |
| <a name="ac34"></a>**AC34** [Перепроверить заменённый пакет или критерий](../quality/acceptance.md#ac34) | [H8](catalog.md#h8) | [S38](processes.md#s38) | [D2](coverage.md#d2) |
| <a name="ac35"></a>**AC35** [Проверить объединённый результат](../quality/acceptance.md#ac35) | [H8](catalog.md#h8) | [S37](processes.md#s37) · [S38](processes.md#s38) | [D2](coverage.md#d2) · [D4](coverage.md#d4) |
| <a name="ac36"></a>**AC36** [Запретить небезопасную поставку](../quality/acceptance.md#ac36) | [H1](catalog.md#h1) | [S39](processes.md#s39) · [S40](processes.md#s40) | [D3](coverage.md#d3) · [A4](coverage.md#a4) |
| <a name="ac37"></a>**AC37** [Не заявить об успехе без наблюдений](../quality/acceptance.md#ac37) | [H1](catalog.md#h1) | [S41](processes.md#s41) | [D4](coverage.md#d4) |
| <a name="ac38"></a>**AC38** [Сверить потерянный ответ и позднее событие](../quality/acceptance.md#ac38) | [H8](catalog.md#h8) | [S40](processes.md#s40) · [S42](processes.md#s42) | [D5](coverage.md#d5) |
| <a name="ac39"></a>**AC39** [Сохранить блокировку при смене издателя](../quality/acceptance.md#ac39) | [H1](catalog.md#h1) | [S42](processes.md#s42) | [D5](coverage.md#d5) |
| <a name="ac40"></a>**AC40** [Вернуться к проверенной версии по политике](../quality/acceptance.md#ac40) | [H1](catalog.md#h1) | [S41](processes.md#s41) · [S43](processes.md#s43) | [D4](coverage.md#d4) · [D5](coverage.md#d5) |
| <a name="ac41"></a>**AC41** [Доставить проверенную версию студии](../quality/acceptance.md#ac41) | [H1](catalog.md#h1) | [S37](processes.md#s37) · [S39](processes.md#s39) · [S40](processes.md#s40) · [S41](processes.md#s41) | [D1](coverage.md#d1) · [D2](coverage.md#d2) · [D3](coverage.md#d3) · [D4](coverage.md#d4) |
| <a name="ac42"></a>**AC42** [Запустить автономную установку](../quality/acceptance.md#ac42) | [H11](catalog.md#h11) | [S44](processes.md#s44) · [S45](processes.md#s45) | [I1](coverage.md#i1) · [L1](coverage.md#l1) · [L2](coverage.md#l2) |
| <a name="ac43"></a>**AC43** [Проверить целостность и повтор переноса](../quality/acceptance.md#ac43) | [H1](catalog.md#h1) | [S46](processes.md#s46) · [S47](processes.md#s47) | [I2](coverage.md#i2) · [C4](coverage.md#c4) |
| <a name="ac44"></a>**AC44** [Разделить остаток и повтор платежа](../quality/acceptance.md#ac44) | [H1](catalog.md#h1) | [S50](processes.md#s50) · [S51](processes.md#s51) | [I3](coverage.md#i3) · [C1](coverage.md#c1) |
| <a name="ac45"></a>**AC45** [Сохранить изоляцию при смене тарифа](../quality/acceptance.md#ac45) | [H1](catalog.md#h1) | [S50](processes.md#s50) · [S5](processes.md#s5) | [I3](coverage.md#i3) · [A1](coverage.md#a1) |
| <a name="ac46"></a>**AC46** [Не возродить удалённый проект из копии](../quality/acceptance.md#ac46) | [H11](catalog.md#h11) | [S48](processes.md#s48) · [S49](processes.md#s49) · [S55](processes.md#s55) | [I4](coverage.md#i4) · [C3](coverage.md#c3) |
| <a name="ac47"></a>**AC47** [Обновить причину без дублей под нагрузкой](../quality/acceptance.md#ac47) | [H11](catalog.md#h11) | [S52](processes.md#s52) · [S53](processes.md#s53) | [I5](coverage.md#i5) · [L3](coverage.md#l3) |
| <a name="ac48"></a>**AC48** [Сравнить два хоста и разные машины](../quality/acceptance.md#ac48) | [H11](catalog.md#h11) | [S44](processes.md#s44) · [S45](processes.md#s45) | [L1](coverage.md#l1) · [L2](coverage.md#l2) · [L3](coverage.md#l3) · [L4](coverage.md#l4) |

### Дополнительные границы

| Сценарий и ожидаемый результат | Наблюдает | Шаги | Основания |
| --- | --- | --- | --- |
| <a name="ac49"></a>**AC49** [Остановиться без независимого рассмотрения](../quality/acceptance.md#ac49) | [H1](catalog.md#h1) | [S24](processes.md#s24) · [S26](processes.md#s26) · [S27](processes.md#s27) | [P1](coverage.md#p1) · [P3](coverage.md#p3) · [F3](coverage.md#f3) |
| <a name="ac50"></a>**AC50** [Найти дефицит одновременных мест](../quality/acceptance.md#ac50) | [H8](catalog.md#h8) | [S32](processes.md#s32) · [S39](processes.md#s39) | [F3](coverage.md#f3) · [D3](coverage.md#d3) |
| <a name="ac51"></a>**AC51** [Закрыть цель без безопасной сверки](../quality/acceptance.md#ac51) | [H8](catalog.md#h8) | [S39](processes.md#s39) · [S42](processes.md#s42) | [D1](coverage.md#d1) · [D5](coverage.md#d5) |
| <a name="ac52"></a>**AC52** [Проверить границу отмены и повтор в студии](../quality/acceptance.md#ac52) | [H8](catalog.md#h8) | [S17](processes.md#s17) · [S38](processes.md#s38) | [G4](coverage.md#g4) · [V1](coverage.md#v1) · [D2](coverage.md#d2) |

## Предложены после обхода графа

У этих четырёх шагов не нашлось прямого примера в исходной матрице. Ниже указаны новые проверяемые ожидания для обсуждения. До принятия это часть черновика.

| Новый пример | Вход и действие | Ожидаемый результат и что сохранено | Наблюдает | Шаги | Основания |
| --- | --- | --- | --- | --- | --- |
| <a name="ac53"></a>**AC53** Восстановление при открытом подтверждении | У владельца открыты личный запрос и подключение агента. Восстановить учётную запись резервным средством, затем ответить из старой сессии. | Старая сессия и прежнее подключение потеряли силу. Незавершённое решение требует нового просмотра и действующего средства подтверждения. Релиза нет, права других участников прежние. | [H1](catalog.md#h1) | [S2](processes.md#s2) · [S20](processes.md#s20) | [A1](coverage.md#a1) · [A2](coverage.md#a2) |
| <a name="ac54"></a>**AC54** Архивирование ветки в момент просмотра | Кандидат включает две ветки. Редактор архивирует одну из них, восстанавливает её и снова открывает прежнего кандидата. | Утративший готовность кандидат сохраняет исходный состав. Ветка восстановлена со своей базой. Для нового решения требуется актуальная сборка. Вторая ветка и текущий релиз не изменены. | [H2](catalog.md#h2) · [H1](catalog.md#h1) | [S10](processes.md#s10) · [S15](processes.md#s15) · [S19](processes.md#s19) | [RL2](coverage.md#rl2) · [U2](coverage.md#u2) |
| <a name="ac55"></a>**AC55** Отказ от передачи данных помощнику | Читатель в режиме чтения отклоняет отправку фрагмента внешней модели. Уже подключённый клиент пытается записать предложение в ветку. | Фрагмент не передан, платный запрос не начат. Запись отклонена, права не расширены. Чтение допустимой версии по-прежнему доступно. | [H3](catalog.md#h3) · [H1](catalog.md#h1) | [S11](processes.md#s11) · [S12](processes.md#s12) | [A3](coverage.md#a3) · [U3](coverage.md#u3) |
| <a name="ac56"></a>**AC56** Удаление во время неизвестной операции | При открытом эффекте владелец запросил удаление. После сверки и закрытия проекта он восстановил его до истечения установленного срока. | До сверки окончательной очистки нет. При закрытии новые работы остановлены. После разрешённого восстановления история доступна, старая внешняя операция не отправляется повторно. | [H1](catalog.md#h1) | [S54](processes.md#s54) · [S42](processes.md#s42) · [S55](processes.md#s55) | [I4](coverage.md#i4) · [A2](coverage.md#a2) · [D5](coverage.md#d5) |
