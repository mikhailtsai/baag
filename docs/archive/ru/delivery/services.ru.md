# Фоновый запуск раннеров через systemd

[English](https://github.com/mikhailtsai/baag/blob/925c812/docs/delivery/services.md) · [Подключение раннера](local.ru.md) · [Автоматическая поставка](../automatic-delivery.ru.md) · [Сервер приложения](../product-service.ru.md)

Один экземпляр [службы](https://github.com/mikhailtsai/baag/blob/925c812/examples/systemd/baag-runner@.service) обслуживает один подтверждённый профиль. Для разработки, проверки и деплоя заведите отдельные экземпляры, например `lessons-builder`, `lessons-browser` и `lessons-deploy`. Студия и приложение по-прежнему запускаются отдельно.

1. Под той же учётной записью ОС [подключите раннер в терминале](local.ru.md). Сверьте код и отпечаток в студии. Дождитесь, пока раннер освободится, и остановите процесс через Ctrl+C. После последнего сигнала старая сессия удерживает доступ до 45 секунд. Действующее назначение может увеличить время ожидания.
2. Из каталога репозитория установите шаблон и заполните [закрытый файл профиля](https://github.com/mikhailtsai/baag/blob/925c812/examples/systemd/runner.env.example). Для каждого экземпляра замените `lessons-builder` на своё имя.

```sh
umask 077
mkdir -p "$HOME/.config/systemd/user" "$HOME/.config/baag/runners"
systemd-analyze --user verify examples/systemd/baag-runner@.service
install -m 644 examples/systemd/baag-runner@.service "$HOME/.config/systemd/user/"
profile="$HOME/.config/baag/runners/lessons-builder.env"
if [ ! -e "$profile" ]; then
  install -m 600 examples/systemd/runner.env.example "$profile"
fi
${EDITOR:-vi} "$profile"
```

3. Задайте полный путь к репозиторию, URL проекта, прежнее имя раннера и тип исполнителя (`local`, `pi`, `claude`, `browser` или `devops`). Сохраните прежние настройки модели, инструкций, ресурсов, каталога ключей и файлов Git. В `PATH` должны находиться Node.js и нужные инструменты. В [файле окружения](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#EnvironmentFile=) указывайте полные пути. Переменные оболочки и `~` не раскрываются. Не записывайте токены в этот файл. Для DevOps выберите один путь, `BAAG_PRODUCT_SOCKET` либо `BAAG_DEPLOY_CONFIG`. Перед платными заданиями проверьте учётную запись клиента.
4. Запустите службу. В разделе «Реализация» убедитесь, что машина доступна.

```sh
systemctl --user daemon-reload
systemctl --user enable --now baag-runner@lessons-builder.service
systemctl --user status baag-runner@lessons-builder.service
journalctl --user -u baag-runner@lessons-builder.service -n 30 --no-pager
```

Режим `BAAG_RUNNER_PAIRED_ONLY=1` разрешает читать прежний ключ и брать задания. Создание ключей, запросы на привязку и вывод кода подключения закрыты. При недоступности студии раннер или [менеджер служб](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Restart=) повторит попытку. Код выхода 77 останавливает автозапуск после ошибки. Проверьте учётную запись, адрес, профиль и права. При смене профиля подключите его в терминале. После отзыва доступа новую привязку разрешает владелец.

Для работы после выхода из учётной записи и запуска при загрузке проверьте `loginctl show-user "$USER" -p Linger`. Если оператор разрешает фоновую работу, [включите её](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) командой `loginctl enable-linger "$USER"`. Это касается всей учётной записи. Проверьте запуск после перезагрузки. Спящая машина работу не выполняет. Туннель до студии при необходимости поддерживайте отдельно.

Перед обновлением образа, исходников или ключей дождитесь освобождения машины и остановите службу. Чтобы отключить её автозапуск, выполните следующую команду.

```sh
systemctl --user disable --now baag-runner@lessons-builder.service
```

Для вывода машины из эксплуатации отзовите доступ в студии. При другом менеджере процессов задайте `BAAG_RUNNER_PAIRED_ONLY=1`, запускайте `node src/runner/client.ts` с прежними аргументами и останавливайте повторы при коде 77.

В обычный набор тестов входит проверка CLI на вымышленном проекте. На Linux с пользовательским менеджером команда `BAAG_TEST_SYSTEMD=1 node --test tests/runner-service.test.ts` дополнительно проверяет шаблон и временную службу до отзыва доступа. Постоянная служба при этом не устанавливается.
