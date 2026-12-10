/**
 * Слой представления: роутинг, отрисовка страниц и админ-панель.
 *
 * Вся «чистая» логика (расчёты, валидация, хранилище) находится в assets/js/logic.js
 * и доступна как window.FTLogic. Здесь — только DOM и события.
 *
 * Принципы:
 *   • никаких inline-скриптов и inline-стилей — это позволяет включить строгую CSP;
 *   • пользовательский ввод всегда экранируется (защита от XSS и «сломанной» вёрстки);
 *   • все изменения данных проходят через saveData() → localStorage + перерисовка.
 */
(function () {
    'use strict';

    var L = window.FTLogic;
    var S = window.FTSync;
    var P = window.FTPhoto;
    var CONFIG = L.CONFIG;
    var SETTINGS = window.FT_CONFIG || {};
    var PHOTO = SETTINGS.photo || {};
    var KEYS = SETTINGS.storageKeys || {
        token: 'ft.githubToken',
        autoPublish: 'ft.autoPublish',
        publishedAt: 'ft.publishedAt',
        localBackup: 'ft.localBackup',
        localEdits: 'ft.localEdits',
        // Новая версия сайта, под которую страница уже перезагружалась (sessionStorage)
        buildReloaded: 'ft.buildReloaded',
        // Примерка оформления: стиль, выбранный только на этом устройстве
        themePreview: 'ft.themePreview'
    };

    /** Состояние приложения (в хранилище попадает только state.data). */
    var state = {
        data: L.createDefaultData(),
        dataFromStorage: false,
        initialized: false,
        settingsOpen: false,
        storage: null,
        storageAvailable: true,
        admin: false,
        route: 'home',
        matchesFilter: 'all',
        /** Открытый матч на публичной странице матчей (null — показывается список). */
        publicMatchId: null,
        /** Открытая команда на публичной странице команд (null — показывается список). */
        publicTeamId: null,
        /** Команда, у которой на странице раскрыт состав (null — состав свёрнут). */
        squadTeamId: null,
        /**
         * Сортировка таблиц: имя таблицы → { key, dir }. Пустой key — исходный порядок.
         * scorers — «Лучшие бомбардиры», allPlayers — страница «Все игроки», squad — состав команды.
         */
        sorting: {
            scorers: { key: '', dir: 'asc' },
            allPlayers: { key: '', dir: 'asc' },
            squad: { key: '', dir: 'asc' }
        },
        /** Открытый игрок: команда и номер в заявке (null — карточка игрока не открыта). */
        publicPlayerTeamId: null,
        publicPlayerIndex: null,
        /** Просмотр фотографии на весь экран: { teamId, index } (null — просмотр закрыт). */
        imageViewer: null,
        /** Элемент, на который вернём фокус после закрытия просмотра. */
        imageViewerFocus: null,
        /** Стек посещённых страниц для кнопки «Назад» (в памяти, до перезагрузки). */
        history: [],
        /** Предпросмотр только что загруженных фото: путь → data-URL (до появления файла на сайте). */
        photoPreviews: {},
        /** Сколько раз пытались догрузить картинку: путь → число попыток. */
        photoRetries: {},
        /** Снимок счётов матчей: нужен, чтобы подсветить только что изменившийся результат. */
        matchScores: null,
        /** Матчи со свежим результатом: у них загорается «лампа» в оформлении «Афиша матча». */
        freshMatchIds: null,
        /** Таймер снятия класса появления контента (см. playStagger). */
        staggerTimer: null,
        /** Игрок, чьё фото сейчас загружается: { teamId, index } (null — никто). */
        photoBusy: null,
        /* Турнирная таблица: компактный вид (без горизонтальной прокрутки).
           Влияет только на телефонах — остальные размеры экрана показывают все столбцы. */
        standingsCompact: true,
        editingTeamId: null,
        editingMatchId: null,
        editingPlayer: null,
        /** Игрок, чьи игровой номер и принадлежность заполняет администратор: { teamId, index }. */
        editingPlayerInfo: null,
        /** Игрок, которому администратор назначает ручной пропуск матчей: { teamId, index }. */
        editingBan: null,
        /** Форма ручного пропуска в карточке матча открыта для матча с этим id (null — закрыта). */
        matchBanMatchId: null,
        /** Команда, выбранная в форме ручного пропуска карточки матча (null — первая в списке). */
        banTeamId: null,
        /** Открытая команда в разделе «Команды» (null — показывается список команд). */
        selectedTeamId: null,
        /** Открытый матч в разделе «Матчи» (null — показывается список матчей). */
        openMatchId: null,
        /** Открытый раздел админки: «Команды» или «Матчи» (см. ADMIN_TABS). */
        adminTab: 'teams'
    };

    /**
     * Состояние синхронизации с репозиторием GitHub.
     * Токен и метка последней публикации живут только в localStorage этого устройства.
     */
    /** Состояние синхронизации с репозиторием GitHub. */
    var sync = {
        client: null,
        token: '',
        sha: null,
        publishedAt: '',
        autoPublish: false,
        publishing: false,
        pullCompleted: false,
        lastAction: '',
        lastError: '',
        lastPullError: '',
        lastCommitUrl: '',
        /** Откуда пришли последние данные: 'api', 'repository' или 'site'. */
        lastSource: '',
        timer: null,
        refreshTimer: null,
        /** Идёт запрос данных из репозитория (второй одновременно не нужен). */
        pulling: false,
        /** Когда последний раз обновлялись автоматически (защита от частых запросов). */
        lastAutoPullAt: 0
    };

    /* ================================================================== */
    /* Настройки синхронизации и токен (локально на устройстве)           */
    /* ================================================================== */

    function readStoredValue(key) {
        try {
            return state.storage ? state.storage.getItem(key) : null;
        } catch (error) {
            return null;
        }
    }

    function writeStoredValue(key, value) {
        try {
            if (!state.storage) {
                return;
            }

            if (value === null || value === undefined) {
                state.storage.removeItem(key);
            } else {
                state.storage.setItem(key, String(value));
            }
        } catch (error) {
            // приватный режим браузера — просто игнорируем
        }
    }

    function readSyncSettings() {
        sync.token = readStoredValue(KEYS.token) || '';
        sync.publishedAt = readStoredValue(KEYS.publishedAt) || '';

        var storedAuto = readStoredValue(KEYS.autoPublish);
        sync.autoPublish = storedAuto === null ? Boolean(sync.token) : storedAuto === '1';
    }

    function createSyncClient() {
        if (!S || typeof S.createClient !== 'function') {
            return null;
        }

        return S.createClient({
            github: SETTINGS.github,
            getToken: function () { return sync.token; },
            fetch: (typeof window.fetch === 'function') ? window.fetch.bind(window) : undefined
        });
    }

    /**
     * Есть ли на устройстве правки, которые ещё не попали в репозиторий.
     * Отметка ставится при каждом изменении и снимается после публикации
     * или после загрузки версии из репозитория.
     */
    function hasUnpublishedEdits() {
        return Boolean(readStoredValue(KEYS.localEdits));
    }

    function markUnpublishedEdits() {
        writeStoredValue(KEYS.localEdits, state.data.updatedAt || new Date().toISOString());
    }

    function clearUnpublishedEdits() {
        writeStoredValue(KEYS.localEdits, null);
    }

    function isDirty() {
        return Boolean(state.admin && hasUnpublishedEdits());
    }

    function schedulePublish() {
        if (!sync.autoPublish || !sync.token || !sync.client) {
            return;
        }

        if (sync.timer) {
            window.clearTimeout(sync.timer);
        }

        var delay = Number(SETTINGS.autoPublishDelayMs);
        if (!Number.isFinite(delay) || delay < 0) {
            delay = 12000;
        }

        sync.timer = window.setTimeout(function () {
            sync.timer = null;
            publishNow({ silent: true });
        }, delay);
    }

    /* ================================================================== */
    /* Небольшие помощники DOM                                            */
    /* ================================================================== */

    function $(id) {
        return document.getElementById(id);
    }

    function qsa(selector) {
        return Array.prototype.slice.call(document.querySelectorAll(selector));
    }

    function esc(value) {
        return L.escapeHtml(value);
    }

    /** Иконка из инлайнового SVG-спрайта (см. index.html). */
    function icon(name, extraClass) {
        return '<svg class="icon' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true"><use href="#i-' +
            esc(name) + '"></use></svg>';
    }

    function teamBadge(team, small) {
        if (!team) {
            return '';
        }

        return '<span class="team-badge ' + L.badgeColorForTeam(team.id) + (small ? ' team-badge-sm' : '') +
            '" aria-hidden="true">' + esc(L.getTeamInitials(team.name)) + '</span>';
    }

    function statusPill(match) {
        return match.finished
            ? '<span class="status-pill finished">' + icon('check') + 'Завершён</span>'
            : '<span class="status-pill upcoming">' + icon('clock') + 'Предстоит</span>';
    }

    /* ================================================================== */
    /* Фото игроков                                                       */
    /* ================================================================== */

    /** Настройки подготовки фото: значения по умолчанию — в assets/js/photo.js. */
    function photoSettings() {
        return {
            folder: PHOTO.folder,
            maxSize: PHOTO.maxSize,
            quality: PHOTO.quality,
            maxSourceBytes: PHOTO.maxSourceBytes,
            maxResultBytes: PHOTO.maxResultBytes
        };
    }

    /**
     * Настройки сжатия фотографий команды: пропорции сохраняются, длинная сторона —
     * до galleryMaxSize (по умолчанию 1920 px), поэтому в полноэкранном просмотре
     * картинка остаётся чёткой. Имя файла считается по содержимому, чтобы разные
     * снимки одной команды не перезаписывали друг друга.
     */
    function photoGallerySettings() {
        return {
            folder: PHOTO.folder,
            prefix: 'team-photo-',
            byContent: true,
            fit: 'inside',
            maxSize: Number(PHOTO.galleryMaxSize) || 1920,
            quality: PHOTO.galleryQuality === undefined ? 0.86 : PHOTO.galleryQuality,
            maxSourceBytes: PHOTO.maxSourceBytes,
            maxResultBytes: Number(PHOTO.galleryMaxResultBytes) || 1200 * 1024
        };
    }

    /**
     * Адрес фото игрока для <img>. Только что загруженное фото появляется на сайте
     * не сразу (публикация занимает около минуты), поэтому до перезагрузки страницы
     * показываем локальный предпросмотр из памяти.
     */
    function photoUrl(teamId, player) {
        var path = L.getPhoto(state.data, teamId, player);

        if (!path) {
            return '';
        }

        return state.photoPreviews[path] || path;
    }

    /** Есть ли у игрока фото (учитывая только что загруженное). */
    function hasPlayerPhoto(teamId, player) {
        return photoUrl(teamId, player) !== '';
    }

    /** Адрес эмблемы команды (или только что загруженной — из памяти). */
    function teamPhotoUrl(teamId) {
        var path = L.getTeamPhoto(state.data, teamId);

        if (!path) {
            return '';
        }

        return state.photoPreviews[path] || path;
    }

    /** Есть ли у команды эмблема. */
    function hasTeamPhoto(teamId) {
        return teamPhotoUrl(teamId) !== '';
    }

    /**
     * Фотографии команды для страницы: пути из данных, а для только что загруженных —
     * предпросмотр из памяти (файл появится на сайте через минуту, см. photoPreviews).
     */
    function teamImageUrls(teamId) {
        return L.getTeamImages(state.data, teamId).map(function (path) {
            return state.photoPreviews[path] || path;
        });
    }

    /**
     * Эмблема команды, а если её нет — бейдж с инициалами.
     * options: { small } — 32 px, { big } — 56 px, иначе 40 px.
     */
    function teamAvatar(team, options) {
        if (!team) {
            return '';
        }

        var opts = options || {};
        var side = opts.big ? 56 : (opts.small ? 32 : 40);
        var className = 'team-photo' + (opts.big ? ' team-photo-lg' : (opts.small ? ' team-photo-sm' : ''));
        var url = teamPhotoUrl(team.id);

        if (url) {
            return photoImage(url, {
                className: className,
                side: side,
                path: L.getTeamPhoto(state.data, team.id),
                fallbackClass: 'team-badge ' + L.badgeColorForTeam(team.id) +
                    (opts.big ? ' team-badge-lg' : (opts.small ? ' team-badge-sm' : '')),
                fallbackText: L.getTeamInitials(team.name)
            });
        }

        return teamBadge(team, opts.small);
    }

    /**
     * Паузы перед повторной попыткой догрузить картинку, миллисекунды.
     * Публикация файла на сайте занимает около минуты: за это время фото успевает
     * появиться, а без повторов браузер запомнил бы ответ 404 и показал «сломанную»
     * картинку ещё долго после публикации.
     */
    function photoRetryDelays() {
        var delays = PHOTO.retryDelays;

        return Array.isArray(delays) && delays.length ? delays : [4000, 15000, 45000];
    }

    /**
     * Картинка аватара. Для файлов из репозитория добавляем служебные атрибуты:
     * путь (для повторной попытки) и запасной бейдж с инициалами.
     */
    function photoImage(url, options) {
        var opts = options || {};
        var size = ' alt=""' + (opts.side ? ' width="' + opts.side + '" height="' + opts.side + '"' : '') +
            ' loading="lazy"';
        var local = String(url).indexOf('data:') === 0;

        // Предпросмотр из памяти (data:…) всегда на месте — повторять нечего
        if (local) {
            return '<img class="' + opts.className + '" src="' + esc(url) + '"' + size + '>';
        }

        return '<img class="' + opts.className + ' photo-retry" src="' + esc(url) + '"' + size +
            ' data-photo-path="' + esc(opts.path) + '"' +
            ' data-fallback-class="' + esc(opts.fallbackClass) + '"' +
            ' data-fallback-text="' + esc(opts.fallbackText) + '">';
    }

    /** Картинка не загрузилась: пробуем ещё раз (с обходом кэша), затем показываем инициалы. */
    function handlePhotoError(image) {
        var path = image.getAttribute('data-photo-path') || '';
        var delays = photoRetryDelays();
        var attempt = (state.photoRetries[path] || 0) + 1;
        var delay = attempt <= delays.length ? delays[attempt - 1] : 0;

        state.photoRetries[path] = attempt;

        if (delay && image.isConnected) {
            window.setTimeout(function () {
                if (image.isConnected) {
                    // ?t= — обход кэша: 404 запомнился бы браузером на 10 минут
                    image.setAttribute('src', path + '?t=' + Date.now());
                }
            }, delay);

            return;
        }

        // Файл так и не появился — вместо «сломанной» картинки показываем инициалы
        if (image.parentNode) {
            var fallback = document.createElement('span');

            fallback.className = image.getAttribute('data-fallback-class') || '';
            fallback.setAttribute('aria-hidden', 'true');
            fallback.textContent = image.getAttribute('data-fallback-text') || '';

            image.parentNode.replaceChild(fallback, image);
        }
    }

    /** Подписка на ошибки загрузки картинок (событие error не всплывает — слушаем перехват). */
    function bindPhotoRetries() {
        document.addEventListener('error', function (event) {
            var image = event.target;

            if (!image || image.tagName !== 'IMG' || !image.classList || !image.classList.contains('photo-retry')) {
                return;
            }

            handlePhotoError(image);
        }, true);
    }

    /**
     * Аватар игрока: фото, а если его нет — кружок с инициалами.
     * options: { small } — 24 px (списки), без флага — 36 px, { big } — 48 px,
     * { detail } — 144 px (крупное фото в карточке игрока).
     */
    function playerAvatar(teamId, player, options) {
        var opts = options || {};
        var side = opts.detail ? 144 : (opts.big ? 48 : (opts.small ? 24 : 36));
        var className = 'player-avatar' + (opts.detail
            ? ' player-avatar-xl'
            : (opts.big ? ' player-avatar-lg' : (opts.small ? ' player-avatar-sm' : '')));
        var url = photoUrl(teamId, player);

        if (url) {
            return photoImage(url, {
                className: className,
                side: side,
                path: L.getPhoto(state.data, teamId, player),
                fallbackClass: className + ' player-avatar-empty',
                fallbackText: L.getTeamInitials(player)
            });
        }

        return '<span class="' + className + ' player-avatar-empty" aria-hidden="true">' +
            esc(L.getTeamInitials(player)) + '</span>';
    }

    /**
     * Игровой номер игрока — компактная плашка рядом с именем («Иванов А. 10»).
     * Номер берётся из данных игрока (админка → «Данные игрока»); если он не задан,
     * возвращается пустая строка и рядом с именем ничего не появляется.
     * options.className — дополнительные классы (например, для крупного шрифта).
     */
    function playerNumberBadge(teamId, player, options) {
        var number = L.getPlayerInfo(state.data, teamId, player).number;

        if (number === '') {
            return '';
        }

        var opts = options || {};

        return '<span class="player-number' + (opts.className ? ' ' + opts.className : '') +
            '" title="Игровой номер: ' + esc(number) + '">' + esc(number) + '</span>';
    }

    /**
     * Игрок ссылкой на свою карточку: фото и имя открывают карточку игрока.
     * options.innerHTML — готовое содержимое (аватар и имя), options.className —
     * дополнительные классы ссылки («chip chip-player», «squad-player» и т. п.).
     * Если игрока нет в заявке (например, его удалили, а записи в матчах остались),
     * выводится просто текст: открывать нечего.
     */
    function playerLink(team, player, options) {
        var opts = options || {};
        var index = L.playerIndex(team, player);
        var inner = opts.innerHTML === undefined ? esc(player) : opts.innerHTML;

        if (!team || index < 0) {
            return opts.className
                ? '<span class="' + opts.className + '">' + inner + '</span>'
                : inner;
        }

        return '<a class="player-link' + (opts.className ? ' ' + opts.className : '') + '" href="' +
            playerHash(team.id, index) + '" data-action="player-public-open" data-team="' + L.toInt(team.id) +
            '" data-index="' + index + '" title="Открыть карточку игрока: ' + esc(player) + '">' + inner + '</a>';
    }

    /** Кнопка выбора файла: label + скрытый input (без inline-скриптов, CSP не нарушается). */
    function photoInput(teamId, index, player, hasPhoto) {
        var label = hasPhoto ? 'Заменить фото' : 'Загрузить фото';

        return '<label class="btn btn-sm btn-ghost" title="' + esc(label) + '">' +
            icon('photo') +
            '<input type="file" class="sr-only" accept="image/*" data-photo-team="' + L.toInt(teamId) +
                '" data-photo-index="' + index + '" aria-label="' + esc(label + ': ' + player) + '">' +
        '</label>';
    }

    /**
     * Общая загрузка фото (игрока или эмблемы команды): сжатие в браузере →
     * файл в репозиторий → путь в данных. Это два отдельных коммита: сначала
     * картинка, потом ссылка на неё в data.json (публикуется как обычно, saveData).
     *
     * options: { kind, teamId, index, name, prefix, action, done, apply }
     *   kind   — 'player' или 'team' (для индикатора «Загружаю…»),
     *   name   — имя для файла и текстов, prefix — префикс имени файла (team-),
     *   action — текст коммита файла, done — сообщение после загрузки,
     *   apply  — записывает готовый путь в данные.
     */
    function uploadPhoto(file, options) {
        var opts = options || {};
        var team = L.findTeam(state.data.teams, opts.teamId);

        if (!team || !file) {
            return;
        }

        if (!sync.client) {
            toast('Синхронизация с репозиторием недоступна', 'error');
            return;
        }

        if (!String(sync.token || '').trim()) {
            toast('Сначала сохраните токен GitHub в «Настройках» — без него фото не попадут в репозиторий', 'error');
            return;
        }

        if (!P || typeof P.prepare !== 'function') {
            toast('Браузер не поддерживает подготовку фотографий', 'error');
            return;
        }

        state.photoBusy = {
            kind: opts.kind || 'player',
            teamId: L.toInt(team.id),
            index: opts.index === undefined ? null : opts.index
        };
        renderAdmin();

        var settings = photoSettings();

        // Дополнительные настройки сжатия (галерея команды: пропорции и более крупный размер)
        Object.keys(opts.settings || {}).forEach(function (key) {
            settings[key] = opts.settings[key];
        });

        settings.teamId = L.toInt(team.id);
        settings.player = opts.name || team.name;

        // Префикс из opts важнее общего: у эмблемы он 'team-', у фото игрока — пустой,
        // а у галереи команды приходит в opts.settings ('team-photo-')
        if (opts.prefix !== undefined) {
            settings.prefix = opts.prefix;
        }

        return P.prepare(file, settings)
            .then(function (prepared) {
                if (!prepared.ok) {
                    return { ok: false, error: prepared.error };
                }

                return sync.client.uploadFile(prepared.path, prepared.base64, opts.action).then(function (result) {
                    if (result.ok) {
                        result.path = prepared.path;
                        result.bytes = prepared.bytes;
                        result.preview = 'data:' + (prepared.mime || 'image/jpeg') + ';base64,' + prepared.base64;
                    }

                    return result;
                });
            })
            .then(function (result) {
                state.photoBusy = null;

                if (!result || !result.ok) {
                    renderAdmin();
                    toast((result && result.error) || 'Не удалось загрузить фото', 'error');
                    return { ok: false, error: (result && result.error) || '' };
                }

                // Файл на сайте появится через минуту: до перезагрузки показываем его из памяти
                state.photoPreviews[result.path] = result.preview;

                opts.apply(result.path);

                if (result.htmlUrl) {
                    sync.lastCommitUrl = result.htmlUrl;
                }

                // Сообщение можно отключить (opts.done пустое): тогда вызывает сам админ, например
                // при загрузке нескольких фотографий — там показывается одна общая подсказка
                saveData(opts.done
                    ? opts.done + ' (' + P.formatBytes(result.bytes) + ') — файл появится на сайте через ~минуту'
                    : '');

                return { ok: true, path: result.path, bytes: result.bytes };
            });
    }

    /** Загрузка фото игрока. */
    function uploadPlayerPhoto(teamId, index, file) {
        var team = L.findTeam(state.data.teams, teamId);
        var player = (team && team.players[index] !== undefined) ? team.players[index] : '';

        if (!team || !player) {
            toast('Игрок не найден', 'error');
            return;
        }

        uploadPhoto(file, {
            kind: 'player',
            teamId: team.id,
            index: index,
            name: player,
            prefix: '',
            action: 'Фото игрока «' + player + '» (' + team.name + ')',
            done: 'Фото игрока «' + player + '» загружено',
            apply: function (path) {
                L.setPhoto(state.data, team.id, player, path);
            }
        });
    }

    /** Загрузка эмблемы (фото) команды. */
    function uploadTeamPhoto(teamId, file) {
        var team = L.findTeam(state.data.teams, teamId);

        if (!team) {
            toast('Команда не найдена', 'error');
            return;
        }

        uploadPhoto(file, {
            kind: 'team',
            teamId: team.id,
            index: null,
            name: team.name,
            prefix: 'team-',
            action: 'Эмблема команды «' + team.name + '»',
            done: 'Эмблема команды «' + team.name + '» загружена',
            apply: function (path) {
                L.setTeamPhoto(state.data, team.id, path);
            }
        });
    }

    /** Убирает фото игрока из данных (сам файл остаётся в истории репозитория). */
    function removePlayerPhoto(teamId, index) {
        var team = L.findTeam(state.data.teams, teamId);
        var player = (team && team.players[index] !== undefined) ? team.players[index] : '';

        if (!team || !player) {
            return;
        }

        if (!L.hasPhoto(state.data, team.id, player)) {
            toast('У игрока «' + player + '» нет фото');
            return;
        }

        if (!askConfirm('Убрать фото игрока «' + player + '»?\n\n' +
            'Сам файл останется в истории репозитория — при необходимости его можно вернуть.')) {
            return;
        }

        var path = L.getPhoto(state.data, team.id, player);

        delete state.photoPreviews[path];
        L.removePhoto(state.data, team.id, player);

        saveData('Фото игрока «' + player + '» убрано');
    }

    /** Убирает эмблему команды из данных (сам файл остаётся в истории репозитория). */
    function removeTeamPhoto(teamId) {
        var team = L.findTeam(state.data.teams, teamId);

        if (!team) {
            return;
        }

        if (!L.hasTeamPhoto(state.data, team.id)) {
            toast('У команды «' + team.name + '» нет эмблемы');
            return;
        }

        if (!askConfirm('Убрать эмблему команды «' + team.name + '»?\n\n' +
            'Сам файл останется в истории репозитория — при необходимости его можно вернуть.')) {
            return;
        }

        var path = L.getTeamPhoto(state.data, team.id);

        delete state.photoPreviews[path];
        L.removeTeamPhoto(state.data, team.id);

        saveData('Эмблема команды «' + team.name + '» убрана');
    }

    /* --- Фотографии команды (галерея): загрузка, удаление и блок в админке --- */

    /**
     * Загрузка фотографий команды. Файлов можно выбрать сразу несколько —
     * они уходят в репозиторий по очереди (каждая фотография отдельным коммитом),
     * лимит — CONFIG.maxTeamImages на команду.
     */
    function uploadTeamImages(teamId, files) {
        var team = L.findTeam(state.data.teams, teamId);
        var list = Array.prototype.slice.call(files || []);

        if (!team || !list.length) {
            return;
        }

        var left = L.teamImagesLeft(state.data, team.id);

        if (left <= 0) {
            toast('У команды «' + team.name + '» уже ' + CONFIG.maxTeamImages +
                ' фотографии — сначала уберите лишние', 'error');
            return;
        }

        var queue = list.slice(0, left);
        var skipped = list.length - queue.length;
        var settings = photoGallerySettings();
        var added = 0;
        var position = 0;

        var next = function () {
            if (position >= queue.length) {
                toast('Добавлено фотографий: ' + added +
                    (skipped ? '. Не поместилось (предел ' + CONFIG.maxTeamImages + '): ' + skipped : ''),
                    added ? 'success' : 'error');

                return Promise.resolve();
            }

            var file = queue[position];

            position += 1;

            return uploadPhoto(file, {
                kind: 'team-image',
                teamId: team.id,
                index: null,
                name: team.name,
                settings: settings,
                done: '',
                action: 'Фотография команды «' + team.name + '»',
                apply: function (path) {
                    var result = L.addTeamImage(state.data, team.id, path);

                    if (result.ok) {
                        added += 1;
                    } else {
                        toast(result.error, 'error');
                    }
                }
            }).then(function (result) {
                if (!result || !result.ok) {
                    // Про ошибку уже сказали: остальные файлы не грузим, но добавленное сохраняем
                    if (added) {
                        toast('Добавлено фотографий: ' + added, 'info');
                    }

                    return undefined;
                }

                return next();
            });
        };

        return next();
    }

    /** Убирает фотографию команды из галереи (сам файл остаётся в истории репозитория). */
    function removeTeamGalleryImage(teamId, index) {
        var team = L.findTeam(state.data.teams, teamId);
        var paths = L.getTeamImages(state.data, team ? team.id : null);
        var path = index === null ? '' : paths[index];

        if (!team || !path) {
            return;
        }

        if (!askConfirm('Убрать эту фотографию команды «' + team.name + '»?\n\n' +
            'Сам файл останется в истории репозитория — при необходимости его можно вернуть.')) {
            return;
        }

        delete state.photoPreviews[path];
        L.removeTeamImage(state.data, team.id, path);

        // Если эта фотография была открыта на весь экран — закрываем просмотр
        if (state.imageViewer && state.imageViewer.teamId === L.toInt(team.id)) {
            state.imageViewer = null;
        }

        saveData('Фотография убрана');
    }

    /* ================================================================== */
    /* Уведомления и сообщения об ошибках                                 */
    /* ================================================================== */

    function toast(message, type) {
        var container = $('toast-container');

        if (!container) {
            return;
        }

        var kind = type || 'info';
        var icons = { success: 'check', error: 'alert', info: 'info' };
        var element = document.createElement('div');

        element.className = 'toast toast-' + kind;
        element.setAttribute('role', kind === 'error' ? 'alert' : 'status');
        element.innerHTML = icon(icons[kind] || 'info') + '<span>' + esc(message) + '</span>';
        container.appendChild(element);

        window.setTimeout(function () {
            if (element.parentNode) {
                element.parentNode.removeChild(element);
            }
        }, 5000);
    }

    /** Подставляет текст в элемент по id (если такой элемент есть на странице). */
    function setText(elementId, text) {
        var element = $(elementId);

        if (element) {
            element.textContent = text;
        }
    }

    function setFieldError(elementId, message) {
        setText(elementId, message || '');
    }

    function showDataBanner(reason) {
        var banner = $('data-warning');

        if (!banner || !reason) {
            return;
        }

        banner.className = 'banner banner-warning mb-6';
        banner.hidden = false;
        banner.innerHTML = icon('alert') +
            '<span class="flex-1">' + esc(reason) + '</span>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-action="hide-banner">Понятно</button>';
    }

    /* ================================================================== */
    /* Работа с хранилищем                                                */
    /* ================================================================== */

    function getStorage(kind) {
        try {
            return kind === 'session' ? window.sessionStorage : window.localStorage;
        } catch (error) {
            return null;
        }
    }

    /**
     * Сохранение данных + полная перерисовка + необязательное уведомление.
     * options.publish === false — данные пришли из репозитория, публиковать их не нужно.
     */
    function saveData(message, options) {
        var opts = options || {};
        var isLocalChange = opts.publish !== false;

        if (isLocalChange) {
            L.touchData(state.data);
            sync.lastAction = message || sync.lastAction;
            markUnpublishedEdits();
        }

        var result = L.saveToStorage(state.storage, state.data);
        state.storageAvailable = result.ok;
        state.dataFromStorage = true;

        if (!result.ok && result.error) {
            toast(result.error, 'error');
        }

        renderAll();
        renderSyncStatus();

        if (isLocalChange) {
            schedulePublish();
        }

        if (message) {
            toast(message, 'success');
        }

        return result.ok;
    }

    /* ================================================================== */
    /* Синхронизация с репозиторием: статус и чтение                      */
    /* ================================================================== */

    /**
     * Показывает или скрывает блок настроек публикации.
     * Блок живёт в шапке админки за кнопкой «Настройки», а короткий статус
     * публикации всегда виден рядом с ней (см. renderSyncIndicator).
     */
    function renderAdminSettings() {
        var panel = $('admin-settings');
        var button = $('admin-settings-button');

        if (panel) {
            panel.hidden = !state.settingsOpen;
        }

        if (button) {
            button.setAttribute('aria-expanded', state.settingsOpen ? 'true' : 'false');
            button.classList.toggle('btn-primary', state.settingsOpen);
            button.classList.toggle('btn-ghost', !state.settingsOpen);
        }

        if (state.settingsOpen) {
            fillSyncInputs();
            fillDisciplineInputs();
        }

        // Обновляет содержимое панели и короткий статус в шапке
        renderSyncStatus();
    }

    function toggleAdminSettings() {
        state.settingsOpen = !state.settingsOpen;
        renderAdminSettings();
    }

    function openAdminSettings() {
        if (!state.settingsOpen) {
            state.settingsOpen = true;
        }

        renderAdminSettings();
    }

    /** Короткая строка о публикации в шапке админки: видна даже с закрытыми настройками. */
    function renderSyncIndicator() {
        var indicator = $('sync-indicator');

        if (!indicator) {
            return;
        }

        var text;
        var iconName = 'info';

        if (!sync.token) {
            text = 'Публикация не настроена';
            iconName = 'alert';
        } else if (sync.publishing) {
            text = 'Публикуем…';
            iconName = 'upload';
        } else if (sync.lastError) {
            text = 'Ошибка публикации';
            iconName = 'alert';
        } else if (isDirty()) {
            text = 'Есть неопубликованные изменения';
            iconName = 'alert';
        } else if (sync.publishedAt) {
            var published = new Date(sync.publishedAt);
            text = 'Опубликовано в ' + String(published.getHours()).padStart(2, '0') + ':' +
                String(published.getMinutes()).padStart(2, '0');
            iconName = 'check';
        } else {
            text = 'Готово к публикации';
        }

        indicator.innerHTML = icon(iconName) + '<span>' + esc(text) + '</span>';
        indicator.setAttribute('title', text + ' — открыть настройки публикации');
    }

    /** Строка состояния синхронизации в админке и подпись «данные обновлены» в подвале. */
    function renderSyncStatus() {
        var freshness = $('data-freshness');
        var statusElement = $('sync-status');
        var restoreButton = $('github-restore');
        var updatedLabel = state.data.updatedAt ? L.formatDateTime(state.data.updatedAt) : '';

        if (freshness) {
            var autoHint = Number(SETTINGS.refreshIntervalMs) > 0
                ? ' · обновляется автоматически'
                : '';

            freshness.textContent = updatedLabel
                ? 'Данные обновлены: ' + updatedLabel + autoHint +
                    (sync.lastPullError ? ' (нет связи с репозиторием)' : '')
                : '';
        }

        if (restoreButton) {
            restoreButton.hidden = !hasLocalBackup();
        }

        if (!statusElement) {
            return;
        }

        var parts = [];

        if (!sync.token) {
            parts.push('Токен не задан — изменения видны только на этом устройстве.');
        } else if (sync.publishing) {
            parts.push('Публикуем изменения…');
        } else if (sync.lastError) {
            parts.push('Не удалось опубликовать: ' + sync.lastError + '.');
        } else if (isDirty()) {
            parts.push(sync.autoPublish
                ? 'Есть неопубликованные изменения: публикация произойдёт автоматически.'
                : 'Есть неопубликованные изменения — нажмите «Опубликовать сейчас».');
        } else if (sync.publishedAt) {
            parts.push('Опубликовано: ' + L.formatDateTime(sync.publishedAt) + '.');
        } else {
            parts.push('Всё готово к публикации.');
        }

        if (!sync.lastError && updatedLabel) {
            parts.push('Версия данных: ' + updatedLabel + '.');
        }

        if (sync.lastPullError) {
            parts.push('Чтение из репозитория: ' + sync.lastPullError + '.');
        }

        statusElement.innerHTML = esc(parts.join(' ')) +
            (sync.lastCommitUrl
                ? ' <a class="underline hover:text-white" href="' + esc(sync.lastCommitUrl) +
                    '" target="_blank" rel="noopener noreferrer">Открыть коммит</a>'
                : '');

        renderSyncIndicator();
    }

    /** Заполняет поля блока «Публикация» текущими настройками (токен в разметку не подставляем). */
    function fillSyncInputs() {
        var checkbox = $('github-auto');
        var tokenInput = $('github-token');

        if (checkbox) {
            checkbox.checked = sync.autoPublish;
        }

        if (tokenInput) {
            tokenInput.value = '';
            tokenInput.placeholder = sync.token
                ? 'Токен сохранён — введите новый, чтобы заменить'
                : 'github_pat_…';
        }
    }

    /* --- Дисциплина игроков: правила попадания карточек в дисквалификацию --- */

    /**
     * Заполняет поля блока «Дисциплина игроков» текущими правилами.
     * Поля не перезаписываются, пока в них стоит курсор: иначе введённое значение
     * пропало бы при очередной перерисовке страницы.
     */
    function fillDisciplineInputs() {
        var rules = L.getDisciplineSettings(state.data);
        var limit = $('discipline-yellow-limit');
        var period = $('discipline-period');
        var active = document.activeElement;

        if (limit && limit !== active) {
            limit.value = String(rules.yellowLimit);
        }

        if (period && period !== active) {
            period.value = String(rules.yellowPeriodDays);
        }

        renderDisciplineRule();
    }

    /** Подсказка текущего правила: видна и в «Настройках», и в разделе «Матчи». */
    function renderDisciplineRule() {
        var text = L.disciplineRuleText(state.data.settings);

        ['discipline-rule', 'admin-matches-rule'].forEach(function (id) {
            var element = $(id);

            if (element) {
                element.textContent = text;
            }
        });
    }

    /** Сохраняет правила дисциплины из формы администратора. */
    function handleDisciplineSubmit(event) {
        event.preventDefault();

        var limit = $('discipline-yellow-limit');
        var period = $('discipline-period');
        var check = L.validateDisciplineSettings({
            yellowLimit: limit ? limit.value : '',
            yellowPeriodDays: period ? period.value : ''
        });

        if (!check.ok) {
            setFieldError('discipline-form-error', check.error);
            return;
        }

        setFieldError('discipline-form-error', '');
        L.setDisciplineSettings(state.data, check.value);
        fillDisciplineInputs();
        saveData('Правила дисквалификаций сохранены: ' + check.value.yellowLimit + '-я жёлтая карточка ' +
            L.disciplinePeriodText(check.value));
    }

    /* --- Оформление сайта: обычный стиль и «Афиша матча» --- */

    /** Оформление, выбранное администратором для всех зрителей (лежит в данных турнира). */
    function publishedTheme() {
        return L.getTheme(state.data);
    }

    /** Оформление, примеряемое только на этом устройстве ('' — примерки нет). */
    function previewTheme() {
        var saved = readStoredValue(KEYS.themePreview) || '';

        return (saved && L.normalizeTheme(saved) === saved) ? saved : '';
    }

    /** Оформление, которое показывается сейчас: примерка старше общего выбора. */
    function activeTheme() {
        return previewTheme() || publishedTheme();
    }

    /**
     * Применяет оформление к странице: класс theme-afisha на <body> включает стили
     * assets/css/theme-afisha.css. Обычное оформление — это отсутствие класса,
     * поэтому классический вид остаётся ровно таким, как был.
     */
    function applyTheme() {
        var theme = activeTheme();
        var body = document.body;

        if (!body) {
            return theme;
        }

        body.classList.toggle('theme-afisha', theme === 'afisha');
        body.setAttribute('data-theme', theme);

        /* Блик и отклик нот есть только в «Афише»: в другом оформлении слежение снимаем */
        if (theme === 'afisha') {
            startNoteSheen();
        } else {
            stopNoteSheen();
        }

        // Цвет адресной строки на телефоне подстраивается под оформление
        var meta = document.querySelector('meta[name="theme-color"]');

        if (meta) {
            meta.setAttribute('content', theme === 'afisha' ? '#101a2b' : '#1b5e20');
        }

        return theme;
    }

    /** Кнопка выбора оформления (для «всем» и для примерки на устройстве). */
    function themeButton(item, action, active) {
        return '<button type="button" class="btn btn-sm ' + (active ? 'btn-primary' : 'btn-ghost') + '"' +
                ' data-action="' + action + '" data-theme="' + item.id + '"' +
                ' aria-pressed="' + (active ? 'true' : 'false') + '" title="' + esc(
                    action === 'theme-publish'
                        ? 'Оформление «' + item.label + '» для всех зрителей'
                        : 'Примерить оформление «' + item.label + '» на этом устройстве') + '">' +
            (active ? icon('check') : '') + esc(item.label) +
        '</button>';
    }

    /** Блок «Оформление сайта» в настройках админки: что увидят зрители и что видно только у нас. */
    function renderThemeControls() {
        var publishBox = $('theme-publish');
        var previewBox = $('theme-preview');
        var status = $('theme-status');
        var published = publishedTheme();
        var sample = previewTheme();

        if (publishBox) {
            publishBox.innerHTML = L.themeList().map(function (item) {
                return themeButton(item, 'theme-publish', item.id === published);
            }).join('');
        }

        if (previewBox) {
            previewBox.innerHTML = L.themeList().map(function (item) {
                return themeButton(item, 'theme-preview', item.id === sample);
            }).join('') + (sample
                ? '<button type="button" class="btn btn-sm btn-ghost" data-action="theme-preview-off"' +
                    ' title="Убрать примерку и показывать оформление, выбранное для всех">Вернуть как у всех</button>'
                : '');
        }

        if (status) {
            status.textContent = sample
                ? 'На этом устройстве примеряется «' + L.themeLabel(sample) + '». Зрители пока видят «' +
                    L.themeLabel(published) + '»: примерку видите только вы.'
                : 'Сейчас у всех зрителей оформление «' + L.themeLabel(published) + '».' +
                    (published === 'afisha'
                        ? ' Оформление хранится в данных турнира и меняется этой же кнопкой.'
                        : ' Второй стиль «Афиша матча» включается кнопкой выше.');
        }
    }

    /** Кнопка «Примерка»: показывает оформление только на этом устройстве. */
    function previewThemeOn(theme) {
        var id = L.normalizeTheme(theme);

        writeStoredValue(KEYS.themePreview, id);
        applyTheme();
        renderThemeControls();
        toast('Примеряем «' + L.themeLabel(id) + '»: это видно только на этом устройстве');
    }

    /** Убирает примерку: возвращается оформление, выбранное для всех. */
    function previewThemeOff() {
        writeStoredValue(KEYS.themePreview, null);
        applyTheme();
        renderThemeControls();
        toast('Показываем «' + L.themeLabel(publishedTheme()) + '» — как у всех зрителей');
    }

    /**
     * Публикует оформление для всех: значение сохраняется в данных турнира
     * (settings.theme) и уезжает в репозиторий вместе с остальными данными.
     */
    function publishTheme(theme) {
        var id = L.normalizeTheme(theme);

        if (id === publishedTheme()) {
            renderThemeControls();
            return;
        }

        L.setTheme(state.data, id);

        // Примерка больше не нужна: выбранное оформление теперь видно всем
        if (previewTheme() === id) {
            writeStoredValue(KEYS.themePreview, null);
        }

        applyTheme();
        renderThemeControls();
        saveData('Оформление «' + L.themeLabel(id) + '» включено для всех зрителей');
    }

    /* --- Резервная копия перед заменой данных версией из репозитория --- */

    function saveLocalBackup(data) {
        try {
            writeStoredValue(KEYS.localBackup, JSON.stringify(data));
            return true;
        } catch (error) {
            return false;
        }
    }

    function hasLocalBackup() {
        return Boolean(readStoredValue(KEYS.localBackup));
    }

    /** Возвращает данные из резервной копии (если она есть) как локальные изменения. */
    function restoreLocalBackup() {
        var raw = readStoredValue(KEYS.localBackup);

        if (!raw) {
            toast('Резервной копии нет', 'error');
            return;
        }

        var parsed = L.parseImport(raw);

        if (!parsed.ok) {
            toast('Не удалось прочитать резервную копию: ' + parsed.error, 'error');
            return;
        }

        if (!askConfirm('Вернуть данные из резервной копии (' + L.formatDateTime(parsed.data.updatedAt) + ')?\n' +
                'Текущие данные будут заменены. После проверки нажмите «Опубликовать сейчас».')) {
            return;
        }

        state.data = parsed.data;
        L.touchData(state.data); // чтобы копия считалась новым изменением и её можно было опубликовать
        saveData('Данные восстановлены из резервной копии');
    }

    /**
     * Чтение данных из репозитория и обновление страницы.
     *
     * Данные репозитория считаются главными, но если на устройстве администратора есть
     * отличающиеся данные, приложение сначала спросит и сохранит копию — потерять правки нельзя.
     */
    function pullFromRepository(options) {
        var opts = options || {};

        if (!sync.client) {
            return Promise.resolve({ ok: false, error: 'Синхронизация недоступна' });
        }

        // Запрос уже идёт (например, совпали таймер автообновления и возврат во вкладку):
        // второй параллельный запрос ничего не даст
        if (sync.pulling) {
            return Promise.resolve({ ok: false, skipped: true, error: '' });
        }

        sync.pulling = true;

        var done = function (result) {
            sync.pulling = false;
            return result;
        };

        var failed = function (error) {
            sync.pulling = false;
            throw error;
        };

        return sync.client.pull(Date.now(), { fresh: Boolean(opts.fresh) }).then(function (result) {
            if (!result.ok) {
                sync.lastPullError = result.error;
                sync.pullCompleted = true;
                renderSyncStatus();

                if (opts.verbose) {
                    toast('Не удалось получить данные из репозитория: ' + result.error, 'error');
                }

                return result;
            }

            sync.lastPullError = '';
            sync.pullCompleted = true;
            sync.lastSource = result.source || '';

            // Данные уже совпадают — ничего не меняем
            if (S.documentsEqual(state.data, result.data)) {
                sync.publishedAt = result.data.updatedAt || sync.publishedAt;
                sync.lastError = '';
                clearUnpublishedEdits();
                writeStoredValue(KEYS.publishedAt, sync.publishedAt);
                renderSyncStatus();

                if (opts.verbose) {
                    toast('Данные уже совпадают с версией в репозитории', 'info');
                }

                return result;
            }

            // Фоновые обновления не трогают неопубликованные правки
            var localTime = S.timestampOf(state.data);
            var remoteTime = S.timestampOf(result.data);

            // Данные считаются «работой пользователя», если на устройстве есть отметка
            // о неопубликованных правках либо из хранилища загружена версия новее репозитория.
            // Только что созданные демонстрационные данные к таким не относятся.
            var localNewer = localTime > remoteTime;
            var localIsWork = hasUnpublishedEdits() || (state.dataFromStorage && localNewer);

            // 1. На устройстве есть неопубликованная работа — фоновая синхронизация её не трогает
            if (localIsWork && !opts.force) {
                renderSyncStatus();
                return result;
            }

            // 2. Пользователь сам просит «забрать из репозитория»: если есть работа,
            //    сначала спрашиваем и сохраняем копию
            if (localIsWork && !opts.confirmed &&
                !askConfirm('На этом устройстве есть данные, которых нет в репозитории' +
                    (hasUnpublishedEdits() ? ' (похоже, они ещё не опубликованы)' : '') + '.\n' +
                    'Заменить их версией из репозитория (от ' + L.formatDateTime(result.data.updatedAt) + ')?\n' +
                    'Копия текущих данных будет сохранена: её можно вернуть кнопкой «Восстановить копию».')) {
                renderSyncStatus();

                if (opts.verbose) {
                    toast('Данные оставлены без изменений — их можно опубликовать кнопкой «Опубликовать сейчас»', 'info');
                }

                return result;
            }

            // 3. Остальные случаи (устаревшая копия, первый визит) — спокойно заменяем
            var backupSaved = state.admin && localIsWork ? saveLocalBackup(state.data) : false;

            state.data = result.data;
            state.dataFromStorage = true;
            clearUnpublishedEdits();
            sync.publishedAt = result.data.updatedAt || '';
            sync.lastError = '';
            writeStoredValue(KEYS.publishedAt, sync.publishedAt);
            saveData('', { publish: false });

            if (opts.auto) {
                // Тихая фоновая подмена данных: посетителю достаточно короткой подсказки
                toast('Результаты обновлены автоматически', 'info');
            } else if (opts.verbose) {
                toast('Данные загружены из репозитория (версия от ' + L.formatDateTime(result.data.updatedAt) + ')' +
                    (backupSaved ? '. Копия прежних данных сохранена' : ''), 'success');
            }

            return result;
        }).then(function (result) {
            /* Заодно смотрим, не вышла ли новая версия сайта: тогда открытая
               страница (например, на телефоне) обновится сама, и зритель получит
               свежие файлы без ручного действия. Обещание нарочно не ждём: данные
               уже показаны, проверка версии — фоновая. */
            checkBuildVersion();

            return result;
        }).then(done, failed);
    }

    /** Публикация данных в репозиторий. */
    function publishNow(options) {
        var opts = options || {};

        if (!sync.client) {
            return Promise.resolve({ ok: false, error: 'Синхронизация недоступна' });
        }

        if (sync.publishing) {
            return Promise.resolve({ ok: false, error: 'Публикация уже выполняется' });
        }

        if (!sync.token) {
            toast('Сначала введите и сохраните токен GitHub', 'error');
            return Promise.resolve({ ok: false, error: 'Не задан токен' });
        }

        sync.publishing = true;
        sync.lastError = '';
        renderSyncStatus();

        return sync.client.checkAccess()
            .then(function (access) {
                if (!access.ok) {
                    return { ok: false, error: access.error };
                }

                sync.sha = access.sha;

                // Файла в репозитории ещё нет — просто создаём его
                if (!access.exists || !access.data) {
                    return sync.client.publish(state.data, sync.sha, S.commitMessage(sync.lastAction));
                }

                // Данные уже совпадают с репозиторием — публиковать нечего (частая ситуация
                // после авто-публикации или повторного нажатия кнопки, и это не ошибка)
                if (S.documentsEqual(state.data, access.data)) {
                    return { ok: true, unchanged: true, sha: access.sha };
                }

                var localTime = S.timestampOf(state.data);
                var remoteTime = S.timestampOf(access.data);

                // С этого устройства ещё не публиковали: нет базовой версии для сравнения
                if (!sync.publishedAt) {
                    return {
                        ok: false,
                        stale: true,
                        error: 'с этого устройства данные ещё не публиковались. ' +
                            'Нажмите «Забрать из репозитория», чтобы получить текущую версию, ' +
                            'и повторите изменения'
                    };
                }

                // В репозитории более новая версия — публикация остановлена
                if (localTime < remoteTime) {
                    return {
                        ok: false,
                        stale: true,
                        error: 'в репозитории версия новее вашей (от ' + L.formatDateTime(access.data.updatedAt) +
                            '). Нажмите «Забрать из репозитория», проверьте данные и повторите публикацию'
                    };
                }

                // Одинаковое время, но разное содержимое: спрашиваем, что важнее
                if (localTime === remoteTime &&
                    !askConfirm('В репозитории версия с тем же временем, но другим содержимым.\n' +
                        'Опубликовать вашу версию поверх?')) {
                    return {
                        ok: false,
                        error: 'публикация отменена: сначала проверьте данные кнопкой «Забрать из репозитория»'
                    };
                }

                return sync.client.publish(state.data, sync.sha, S.commitMessage(sync.lastAction));
            })
            .then(function (result) {
                sync.publishing = false;

                if (result && result.ok) {
                    // Публикация прошла (или публиковать было нечего): отложенная
                    // авто-публикация больше не нужна
                    if (sync.timer) {
                        window.clearTimeout(sync.timer);
                        sync.timer = null;
                    }

                    sync.sha = result.sha || sync.sha;
                    sync.publishedAt = state.data.updatedAt;
                    sync.lastError = '';
                    clearUnpublishedEdits();
                    writeStoredValue(KEYS.publishedAt, sync.publishedAt);

                    if (result.unchanged) {
                        renderSyncStatus();

                        if (!opts.silent) {
                            toast('Изменений нет: данные в репозитории уже совпадают', 'info');
                        }
                    } else {
                        sync.lastCommitUrl = result.htmlUrl || sync.lastCommitUrl;
                        renderSyncStatus();

                        if (!opts.silent) {
                            toast('Результаты опубликованы — их увидят все устройства', 'success');
                        }
                    }
                } else {
                    sync.lastError = (result && result.error) || 'не удалось опубликовать данные';
                    renderSyncStatus();
                    toast('Публикация не выполнена: ' + sync.lastError, 'error');
                }

                return result;
            });
    }

    /** Минимальный зазор между фоновыми обновлениями при возвращении во вкладку. */
    var AUTO_REFRESH_MIN_GAP = 15000;

    /**
     * Автообновление данных у зрителей (и у админа, если нет неопубликованных правок).
     *
     * Пока вкладка открыта, приложение само подтягивает свежую версию из репозитория
     * (интервал — SETTINGS.refreshIntervalMs), а кроме этого обновляется сразу, когда
     * посетитель возвращается во вкладку или появляется связь. Посетителю нажимать
     * ничего не нужно: ручное обновление доступно только администратору в панели
     * («Забрать из репозитория»).
     */
    function startRefreshTimer() {
        var interval = Number(SETTINGS.refreshIntervalMs);

        if (!Number.isFinite(interval) || interval <= 0) {
            return;
        }

        /** Фоновое обновление: не тратим запросы, пока вкладка скрыта, и не дублируем запросы. */
        function autoPull(immediate) {
            if (document.visibilityState === 'hidden' || sync.pulling) {
                return;
            }

            var now = Date.now();

            // Частое переключение вкладок не должно превращаться в поток запросов
            if (immediate && now - sync.lastAutoPullAt < AUTO_REFRESH_MIN_GAP) {
                return;
            }

            sync.lastAutoPullAt = now;
            pullFromRepository({ auto: true, fresh: immediate });
        }

        sync.refreshTimer = window.setInterval(function () {
            autoPull(false);
        }, interval);

        // Возвращение во вкладку: данные могли устареть — проверяем сразу
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') {
                autoPull(true);
            }
        });

        window.addEventListener('focus', function () {
            autoPull(true);
        });

        // Появилась связь или страница вернулась из кэша браузера (кнопка «назад»)
        window.addEventListener('online', function () {
            autoPull(true);
        });

        window.addEventListener('pageshow', function (event) {
            if (event.persisted) {
                autoPull(true);
            }
        });
    }

    /* ================================================================== */
    /* Действия администратора в блоке «Публикация»                       */
    /* ================================================================== */

    function saveTokenFromInput() {
        var input = $('github-token');
        var value = input ? String(input.value).trim() : '';

        if (!value) {
            toast('Вставьте токен GitHub в поле и нажмите «Сохранить токен»', 'error');
            return;
        }

        sync.token = value;
        writeStoredValue(KEYS.token, value);

        if (input) {
            input.value = '';
        }

        // При первом сохранении токена включаем авто-публикацию
        if (readStoredValue(KEYS.autoPublish) === null) {
            sync.autoPublish = true;
            writeStoredValue(KEYS.autoPublish, '1');
        }

        fillSyncInputs();
        renderSyncStatus();
        toast('Токен сохранён на этом устройстве', 'success');

        sync.client.checkAccess().then(function (access) {
            if (!access.ok) {
                sync.lastError = access.error;
                renderSyncStatus();
                toast(access.error, 'error');
                return;
            }

            sync.sha = access.sha;
            sync.lastError = '';
            renderSyncStatus();
            toast(access.exists
                ? 'Доступ к репозиторию есть'
                : 'Доступ есть: файл данных появится при первой публикации', 'success');
        });
    }

    function forgetToken() {
        sync.token = '';
        sync.sha = null;
        sync.lastError = '';
        sync.publishedAt = '';
        writeStoredValue(KEYS.token, null);
        writeStoredValue(KEYS.publishedAt, null);
        fillSyncInputs();
        renderSyncStatus();
        toast('Токен удалён с этого устройства', 'info');
    }

    function checkRepositoryAccess() {
        if (!sync.client) {
            return;
        }

        if (!sync.token) {
            toast('Сначала сохраните токен GitHub', 'error');
            return;
        }

        sync.client.checkAccess().then(function (access) {
            if (!access.ok) {
                sync.lastError = access.error;
                renderSyncStatus();
                toast(access.error, 'error');
                return;
            }

            sync.sha = access.sha;
            sync.lastError = '';
            renderSyncStatus();
            toast(access.exists
                ? 'Доступ к репозиторию есть, файл данных найден'
                : 'Доступ есть: файл данных будет создан при первой публикации', 'success');
        });
    }

    /** Ручное обновление данных из репозитория (кнопка «Забрать из репозитория» в админке). */
    function refreshDataFromRepository() {
        // Если данные отличаются, приложение само спросит подтверждение и сохранит копию
        pullFromRepository({ verbose: true, force: true, fresh: true });
    }

    /* ------------------------------------------------------------------ */
    /* Новая версия сайта: открытая страница обновляется сама              */
    /* ------------------------------------------------------------------ */

    /*
     * Телефон держит страницу открытой сутками, а браузер не перечитывает её сам:
     * посетитель так и остаётся на старых файлах и не видит ни новых разделов, ни
     * переделанной афиши. Поэтому раз в несколько минут сайт спрашивает сам себя
     * (index.html) номер версии файлов и, если он новее, спокойно перезагружает
     * страницу — с подсказкой, чтобы перезагрузка не выглядела случайной.
     *
     * Проверка никому не мешает: она молчит в свёрнутой вкладке, не трогает
     * администратора (незаполненная форма и неопубликованные правки не теряются),
     * идёт не чаще раза в BUILD_CHECK_GAP и срабатывает один раз на версию —
     * цикла перезагрузок быть не может.
     */
    var BUILD_CHECK_GAP = 5 * 60 * 1000;   // реже одной проверки в 5 минут не бывает
    var BUILD_RELOAD_DELAY = 1200;         // пауза, чтобы посетитель успел увидеть подсказку
    var BUILD_PATTERN = /assets\/js\/app\.js\?v=(\d+)/;

    var build = {
        running: 0,       // версия, с которой работает открытая страница
        found: 0,         // версия, найденная на сайте (0 — новее не нашлось)
        pending: 0,       // версия, к которой нужно перейти (0 — переход не нужен)
        scheduled: false, // перезагрузка уже назначена
        checkedAt: 0
    };

    /** Перезагрузка страницы: вынесена отдельно, чтобы автотесты могли её подменить. */
    var reloadPage = function () {
        window.location.reload();
    };

    /** Чтение отметки сессии: под какую версию страница уже перезагружалась. */
    function readSessionValue(key) {
        try {
            var storage = getStorage('session');

            return storage ? storage.getItem(key) : null;
        } catch (error) {
            return null;
        }
    }

    function writeSessionValue(key, value) {
        try {
            var storage = getStorage('session');

            if (storage) {
                storage.setItem(key, String(value));
            }
        } catch (error) {
            // приватный режим браузера — просто игнорируем
        }
    }

    /** Версия сайта из адреса подключённого скрипта: assets/js/app.js?v=56 → 56. */
    function runningBuildVersion() {
        var script = document.querySelector('script[src*="assets/js/app.js"]');
        var match = script ? BUILD_PATTERN.exec(script.getAttribute('src') || '') : null;

        return match ? parseInt(match[1], 10) : 0;
    }

    /** Версия сайта в отданной странице: assets/js/app.js?v=56 → 56. */
    function deployedBuildVersion(html) {
        var match = BUILD_PATTERN.exec(String(html || ''));

        return match ? parseInt(match[1], 10) : 0;
    }

    /**
     * Можно ли перезагрузить страницу прямо сейчас, ничего не потеряв:
     * посетитель смотрит сайт, ничего не заполняет и не оставит неопубликованных правок.
     */
    function canReloadForBuild() {
        if (document.hidden) {
            return false;
        }

        if (state.route === 'admin') {
            return false;
        }

        if (hasUnpublishedEdits()) {
            return false;
        }

        var active = document.activeElement;

        return !(active && /^(input|textarea|select)$/i.test(active.tagName || ''));
    }

    /** Перезагрузка под новую версию: подсказка, короткая пауза, перезагрузка. */
    function reloadForBuild(version) {
        if (!version || build.scheduled) {
            return false;
        }

        if (!canReloadForBuild()) {
            // Версия остаётся найденной: вернёмся к ней, когда перезагрузка станет безопасной
            return false;
        }

        /* Под одну и ту же версию перезагружаемся один раз: разметка может быть
           уже новой, а файл — ещё старым, и без отметки страница зациклилась бы */
        if (readSessionValue(KEYS.buildReloaded) === String(version)) {
            build.pending = 0;
            return false;
        }

        writeSessionValue(KEYS.buildReloaded, version);
        build.scheduled = true;
        toast('Вышла новая версия сайта — обновляем страницу', 'info');

        window.setTimeout(function () {
            build.scheduled = false;

            /* За эти мгновения посетитель мог уйти в админку или начать
               заполнять форму — тогда перезагрузку откладываем до следующей проверки */
            if (!canReloadForBuild()) {
                return;
            }

            build.pending = 0;
            reloadPage();
        }, BUILD_RELOAD_DELAY);

        return true;
    }

    /**
     * Проверка версии сайта. Возвращает обещание с ответом «перезагружаемся ли»:
     * так проверку удобно вызывать и после загрузки данных, и автотестами.
     */
    function checkBuildVersion() {
        if (!build.running) {
            build.running = runningBuildVersion();
        }

        // Новая версия уже найдена, но перезагрузиться помешали (админка, правки,
        // свёрнутая вкладка) — пробуем снова, как только это станет безопасно
        if (build.pending) {
            return Promise.resolve(reloadForBuild(build.pending));
        }

        if (!build.running || Date.now() - build.checkedAt < BUILD_CHECK_GAP) {
            return Promise.resolve(false);
        }

        build.checkedAt = Date.now();

        return window.fetch('index.html', { cache: 'no-store', headers: { 'Accept': 'text/html' } })
            .then(function (response) {
                return response && response.ok && typeof response.text === 'function' ? response.text() : '';
            })
            .then(function (html) {
                var version = deployedBuildVersion(html);

                build.found = version;

                if (version <= build.running) {
                    return false;
                }

                build.pending = version;

                return reloadForBuild(version);
            })
            .catch(function () {
                // Нет сети или страница недоступна — попробуем при следующей проверке
                return false;
            });
    }

    /* ================================================================== */
    /* Публичные страницы                                                 */
    /* ================================================================== */

    /* ------------------------------------------------------------------ */
    /* Движение: единый «язык» анимаций и уважение к настройке системы      */
    /* ------------------------------------------------------------------ */

    /** Длительности движения, мс: отклик, обычное появление, спокойные переходы. */
    var MOTION = { quick: 160, normal: 240, slow: 420 };

    /** Ключ выбора движения на этом устройстве: 'on' | 'off' | пусто (как в системе). */
    var MOTION_KEY = 'ft.motion';

    /** Явный выбор владельца: 'on' / 'off' / '' (пусто — слушаем систему). */
    function storedMotion() {
        var value = readStoredValue(MOTION_KEY);

        return value === 'on' || value === 'off' ? value : '';
    }

    /**
     * Проигрывать ли движение. По умолчанию смотрим системную настройку «меньше движения»,
     * но кнопка «Движение» в подвале перебивает её: владелец может включить анимации
     * даже там, где система их выключает.
     */
    function reduceMotion() {
        var stored = storedMotion();

        if (stored === 'on') {
            return false;
        }

        if (stored === 'off') {
            return true;
        }

        return typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    /** Ставит класс reduce-motion на <html>: по нему стили выключают анимации. */
    function applyMotion() {
        if (document.documentElement) {
            document.documentElement.classList.toggle('reduce-motion', reduceMotion());
        }
    }

    /** Кнопка «Движение» в подвале: показывает состояние и подсказывает, что сделает. */
    function renderMotionControl() {
        var button = $('motion-toggle');

        if (!button) {
            return;
        }

        var quiet = reduceMotion();

        button.textContent = quiet ? 'Движение: выключено' : 'Движение: включено';
        button.setAttribute('aria-pressed', quiet ? 'false' : 'true');
        button.setAttribute('title', quiet
            ? 'Включить анимации: сейчас они выключены (системная настройка «уменьшить движение» или выбор на этом устройстве)'
            : 'Выключить анимации на этом устройстве');
    }

    /** Переключает движение: выбор сохраняется только на этом устройстве. */
    function toggleMotion() {
        var next = reduceMotion() ? 'on' : 'off';

        writeStoredValue(MOTION_KEY, next);
        applyMotion();
        renderMotionControl();

        /* Слежение за бликом живёт по тому же выбору: выключили движение — ноты замерли */
        if (reduceMotion()) {
            stopNoteSheen();
        } else {
            startNoteSheen();
        }

        toast(next === 'on'
            ? 'Анимации включены на этом устройстве'
            : 'Анимации выключены: сайт будет показываться без движения', 'info');
    }

    /**
     * Можно ли проигрывать движение у элемента: он действительно показан на странице
     * и пользователь не просил уменьшить анимацию. В jsdom разметки нет (offsetParent
     * всегда пуст), поэтому там ничего не анимируется — значения ставятся сразу,
     * и тесты читают готовый результат.
     */
    function canAnimate(element) {
        return Boolean(element) && element.offsetParent !== null && !reduceMotion();
    }

    /** Можно ли проигрывать движение вообще (для полноэкранных слоёв вроде просмотра фото). */
    function motionAllowed() {
        return !reduceMotion();
    }

    /* ------------------------------------------------------------------ */
    /* Блик по табло: ноты откликаются, когда полоса света идёт над ними    */
    /* ------------------------------------------------------------------ */

    /* Ширина полосы света в долях табло — та же, что в af-sheen (src/theme-afisha.css).
       Нужна только как запас: обычно браузер отдаёт готовую ширину слоя в пикселях. */
    var SHEEN_WIDTH = 0.46;

    /* Отклик сверяем ~30 раз в секунду: чаще незачем, глаз разницы не видит */
    var SHEEN_STEP = 33;

    var sheenFrame = null;
    var sheenCheckedAt = 0;

    /** Ноты табло (на телефоне часть из них скрыта стилями). */
    function heroNotes() {
        return qsa('.hero-note');
    }

    /** Снимает отклик: ноты возвращаются в покой. */
    function stopNoteSheen() {
        if (sheenFrame !== null) {
            window.cancelAnimationFrame(sheenFrame);
            sheenFrame = null;
        }

        heroNotes().forEach(function (note) {
            note.classList.remove('is-lit');
        });
    }

    /**
     * Следит за бликом на табло: пока полоса света идёт над нотой, та подпрыгивает
     * и качается шире (стиль .hero-note.is-lit), а как только полоса ушла — успокаивается.
     * Место полосы читаем у готового слоя, который двигает CSS-анимация: так отклик идёт
     * ровно в такт и не нужен второй набор таймингов, который со временем разъехался бы.
     */
    function watchNoteSheen(time) {
        var hero = document.querySelector('.hero-band');

        if (!hero || !motionAllowed() || document.hidden || hero.offsetParent === null ||
                activeTheme() !== 'afisha') {
            sheenFrame = null;
            return;
        }

        sheenFrame = window.requestAnimationFrame(watchNoteSheen);

        if (time - sheenCheckedAt < SHEEN_STEP) {
            return;
        }

        sheenCheckedAt = time;

        var layer = window.getComputedStyle(hero, '::before');

        /* Блика нет — откликаться не на что. Так ноты не «залипнут» крупными и яркими,
           если полоса почему-то не двигается (например, анимации сняты стилями темы). */
        var runs = layer.animationName !== 'none' && layer.animationName !== '';
        var shift = 0;
        var matrix = layer.transform;

        // matrix(a, b, c, d, e, f): e — насколько полоса сдвинута по горизонтали
        if (matrix && matrix.indexOf('matrix') === 0) {
            shift = parseFloat(matrix.slice(matrix.indexOf('(') + 1, -1).split(',')[4]) || 0;
        }

        var box = hero.getBoundingClientRect();
        var width = parseFloat(layer.width) || box.width * SHEEN_WIDTH;
        var from = box.left + shift;
        var to = from + width;

        heroNotes().forEach(function (note) {
            /* Место ноты — по её рамке: у SVG нет offsetLeft/offsetWidth, а покачивание
               сдвигает рамку на считаные пиксели, для полосы шириной в пол-табло это ничто */
            var noteBox = note.getBoundingClientRect();

            if (!noteBox.width) {
                note.classList.remove('is-lit'); // нота скрыта на этом экране
                return;
            }

            var middle = noteBox.left + noteBox.width / 2;

            note.classList.toggle('is-lit', runs && middle >= from && middle <= to);
        });
    }

    /** Включает слежение за бликом; повторный вызов ничего не меняет. */
    function startNoteSheen() {
        if (sheenFrame !== null || !motionAllowed() || document.hidden || activeTheme() !== 'afisha') {
            return;
        }

        // jsdom и скрытое табло: показывать нечего — кадры не запрашиваем
        if (!canAnimate(document.querySelector('.hero-band'))) {
            return;
        }

        sheenCheckedAt = 0;
        sheenFrame = window.requestAnimationFrame(watchNoteSheen);
    }

    /** «Набирает» число до нового значения: первое число на главной едет от нуля,
     * дальше — от прежнего (например, 3 → 4 после нового результата).
     * Без движения (в jsdom, при «меньше движения» или на скрытом блоке) ставит сразу.
     * Финальное значение ещё и подстраховывается таймером: в фоновой вкладке
     * requestAnimationFrame не вызывается, и число не должно «застрять» на старом.
     */
    var countToken = 0;

    function countUp(element, value) {
        if (!element) {
            return;
        }

        var target = Number(value) || 0;
        var from = Number(element.textContent);
        var start = isFinite(from) ? from : 0;
        var token = ++countToken;

        element.countUpToken = token;

        function finish() {
            if (element.countUpToken === token) {
                element.textContent = String(target);
            }
        }

        if (!canAnimate(element) || start === target || typeof window.requestAnimationFrame !== 'function') {
            finish();
            return;
        }

        var duration = 700;
        var begun = null;

        window.setTimeout(finish, duration + 150);

        function frame(time) {
            if (element.countUpToken !== token) {
                return;
            }

            if (begun === null) {
                begun = time;
            }

            var progress = Math.min(1, (time - begun) / duration);

            if (progress < 1) {
                var eased = 1 - Math.pow(1 - progress, 3);

                element.textContent = String(Math.round(start + (target - start) * eased));
                window.requestAnimationFrame(frame);
            } else {
                finish();
            }
        }

        window.requestAnimationFrame(frame);
    }

    /** Заставка ещё видна: числа наберём, как только она уйдёт. */
    var countingWait = false;

    /** Вызывает действие, когда заставка ушла (или её нет вовсе). */
    function whenSplashGone(callback) {
        var splash = $('splash');

        if (!splash || splash.hidden) {
            callback();
            return;
        }

        var timer = window.setInterval(function () {
            if (splash.hidden) {
                window.clearInterval(timer);
                callback();
            }
        }, 100);

        // Страховка: если заставку почему-то не закрыли, счётчики всё равно появятся
        window.setTimeout(function () {
            window.clearInterval(timer);
            callback();
        }, 9000);
    }

    /**
     * Плитки-счётчики на главной: команды, матчи, игроки, завершённые.
     * Числа обновляются при любой перерисовке данных, а не только при открытии главной.
     * Пока видна заставка, набор чисел не начинаем: за её время счёт всё равно никто
     * не увидит, а к моменту открытия сайта он был бы уже закончен.
     */
    function renderSiteHead() {
        var stats = L.getStats(state.data);
        var splash = $('splash');

        // Пока ждём заставку, числа не трогаем: их наберёт отложенный вызов
        if (countingWait) {
            return;
        }

        if (splash && !splash.hidden && canAnimate($('stat-teams'))) {
            countingWait = true;
            whenSplashGone(function () {
                countingWait = false;
                renderSiteHead();
            });
            return;
        }

        countUp($('stat-teams'), stats.teams);
        countUp($('stat-matches'), stats.matches);
        countUp($('stat-players'), stats.players);
        countUp($('stat-finished'), stats.finished);
    }

    /**
     * Главная страница: афиша ближайшего матча с отсчётом до начала и список
     * следующих матчей. «Последние результаты» отдельным блоком не выводятся —
     * они в один клик по плитке «Завершено». Когда предстоящих матчей нет
     * (турнир доигран), блоки сами переключаются на последний матч и итоги,
     * чтобы главная не пустовала.
     */
    function renderHome() {
        var groups = L.groupMatchesForAdmin(state.data.matches);
        var next = groups.upcoming.length ? groups.upcoming[0] : null;
        var featured = next || groups.finished[0] || null;
        var rest = next
            ? groups.upcoming.slice(1, 1 + CONFIG.recentMatches)
            : groups.finished.slice(1, 1 + CONFIG.recentMatches);
        var nextBox = $('next-match');
        var upcomingBox = $('upcoming-matches');

        if (!nextBox || !upcomingBox) {
            return;
        }

        setText('next-match-title', next ? 'Ближайший матч' : 'Последний матч');
        setText('upcoming-title', next ? 'Предстоящие матчи' : 'Последние результаты');
        setText('next-match-link', next ? 'Расписание' : 'Все матчи');

        nextBox.innerHTML = featured
            ? nextMatchCard(featured)
            : '<p class="empty-state">Матчей пока нет — расписание появится здесь</p>';

        upcomingBox.innerHTML = rest.length
            ? rest.map(matchCard).join('')
            : '<p class="empty-state">' + (next
                ? 'Больше матчей пока не назначено'
                : 'Завершённых матчей пока нет') + '</p>';

        renderCountdowns();
    }

    /* ------------------------------------------------------------------ */
    /* Отсчёт до ближайшего матча                                          */
    /* ------------------------------------------------------------------ */

    /* Раз в 20 секунд достаточно для отсчёта словами: «через 20 минут» не должен
       отставать от часов. Посекундное табло афиши требует шага в секунду.
       Кадры запрашиваем только пока главная открыта и вкладка видима — как у блика по табло. */
    var COUNTDOWN_STEP = 20000;
    var COUNTDOWN_TICK = 1000;
    var countdownFrame = null;
    var countdownCheckedAt = 0;

    /** Шаг обновления: посекундный отсчёт афиши — секунда, отсчёт словами — 20 секунд. */
    function countdownStep() {
        return qsa('[data-countdown-block].is-parts').length ? COUNTDOWN_TICK : COUNTDOWN_STEP;
    }

    /** Двузначное число для табло: «7» → «07». */
    function twoDigits(value) {
        return (value < 10 ? '0' : '') + value;
    }

    /**
     * Разметка посекундного отсчёта: значение и подпись — отдельными плитками.
     * Плитка дней показывается, только пока сутки остались: меньше суток — табло
     * читается как «часы · минуты · секунды».
     */
    function countdownPartsHtml(parts) {
        var tiles = parts.days > 0
            ? [{
                part: 'days',
                value: String(parts.days),
                unit: L.pluralWord(parts.days, 'день', 'дня', 'дней')
            }]
            : [];

        tiles.push({ part: 'hours', value: twoDigits(parts.hours), unit: 'часов' });
        tiles.push({ part: 'minutes', value: twoDigits(parts.minutes), unit: 'минут' });
        tiles.push({ part: 'seconds', value: twoDigits(parts.seconds), unit: 'секунд' });

        return tiles.map(function (tile) {
            return '<span class="countdown-part" data-part="' + tile.part + '">' +
                '<span class="countdown-value">' + tile.value + '</span>' +
                '<span class="countdown-unit">' + esc(tile.unit) + '</span>' +
            '</span>';
        }).join('');
    }

    /**
     * Обновляет отсчёты на странице и прячет пустые: в прошлое не показываем
     * ничего — вместо выдуманного статуса видна дата.
     *
     * Два вида отсчёта:
     * — [data-countdown] — коротко словами («через 4 дня»): на билетах и в списках;
     * — [data-countdown-block] — табло афиши на главной: плитки «дни · часы · минуты ·
     *   секунды», пока известно время начала. Без времени секунды отсчитывать не от
     *   чего, поэтому табло уступает место словам — точность не выдумывается.
     */
    function renderCountdowns() {
        var now = new Date();

        qsa('[data-countdown]').forEach(function (element) {
            var match = findMatch(element.getAttribute('data-id'));
            var label = match ? L.countdownLabel(match, now) : '';

            if (element.textContent !== label) {
                element.textContent = label;
            }

            element.classList.toggle('is-empty', !label);
        });

        qsa('[data-countdown-block]').forEach(function (element) {
            var match = findMatch(element.getAttribute('data-id'));
            var parts = match ? L.countdownParts(match, now) : null;
            var label = match ? L.countdownLabel(match, now) : '';
            var html = parts ? countdownPartsHtml(parts) : esc(label);

            if (element.innerHTML !== html) {
                element.innerHTML = html;
            }

            element.classList.toggle('is-parts', Boolean(parts));
            element.classList.toggle('is-empty', !parts && !label);
        });
    }

    function watchCountdowns(time) {
        countdownFrame = window.requestAnimationFrame(watchCountdowns);

        if (time - countdownCheckedAt < countdownStep()) {
            return;
        }

        countdownCheckedAt = time;
        renderCountdowns();
    }

    /** Включает живое обновление отсчёта; повторный вызов ничего не меняет. */
    function startCountdowns() {
        var box = $('next-match');

        // Отсчёт — это данные, а не украшение: он идёт и при «меньше движения».
        // Но в фоновой вкладке и в jsdom (нет вёрстки) кадры не запрашиваем.
        if (countdownFrame !== null || document.hidden || !box || box.offsetParent === null) {
            return;
        }

        countdownCheckedAt = 0;
        countdownFrame = window.requestAnimationFrame(watchCountdowns);
    }

    function stopCountdowns() {
        if (countdownFrame === null) {
            return;
        }

        window.cancelAnimationFrame(countdownFrame);
        countdownFrame = null;
    }

    /**
     * Название команды ссылкой на её страницу (для карточек матчей и списков).
     * team — команда (null, если она удалена: тогда выводится просто текст).
     * reverse — бейдж справа, small — уменьшенный бейдж.
     */
    function teamLink(team, name, reverse, small) {
        var badge = team ? teamAvatar(team, { small: !!small }) : '';
        var label = '<span class="team-name font-medium">' + esc(name) + '</span>';
        var content = reverse ? label + badge : badge + label;

        if (!team) {
            return '<span class="flex items-center gap-2 min-w-0">' + content + '</span>';
        }

        return '<a class="team-link' + (reverse ? ' justify-end' : '') + '" href="' + teamHash(team.id) +
            '" data-action="team-public-open" data-id="' + L.toInt(team.id) + '" title="Открыть страницу команды">' +
            content +
        '</a>';
    }

    /**
     * Отметки событий на стороне команды: её собственные голы и карточки плюс
     * автоголы игроков соперника. Мяч в свои ворота засчитывается другой команде,
     * поэтому красный мяч стоит под названием той команды, которой он принёс гол:
     * так мячи на стороне сходятся со счётом этой команды.
     */
    function teamMarks(match, teamId) {
        var events = L.sideEvents(match.events, teamId, L.opponentTeamId(match, teamId));

        return summaryMarks(events, 'match-mark');
    }

    /**
     * Строка «когда играем» в билете: дата, время (если назначено) и отсчёт.
     *
     * withCountdown = false — отсчёт не добавляется: в афише ближайшего матча
     * он стоит отдельной строкой над командами, дублировать его не нужно.
     * Элемент отсчёта ставится всегда, даже если он пуст: renderCountdowns
     * заполняет его по таймеру, а пустой (is-empty) просто не показывается.
     */
    function matchWhenLine(match, withCountdown) {
        var line = '<span class="inline-flex items-center gap-1">' + icon('calendar') +
            esc(L.formatMatchWhen(match, 'long')) + '</span>';

        if (withCountdown === false) {
            return line;
        }

        return line + '<span class="match-countdown is-empty" data-countdown data-id="' +
            L.toInt(match.id) + '"></span>';
    }

    /** Отпечаток счёта матча: пусто — матч ещё не сыгран. */
    function matchScoreKey(match) {
        return match.finished ? match.scoreA + ':' + match.scoreB : '';
    }

    /**
     * Сравнивает счёты всех матчей с прошлой отрисовкой и запоминает новые.
     * Возвращает матчи, у которых счёт только что появился или изменился, —
     * у них на карточке загорится «лампа» (см. markFreshMatches в matchCard и стили «Афиши»).
     */
    function changedMatchIds() {
        var previous = state.matchScores;
        var next = {};
        var changed = null;

        state.data.matches.forEach(function (match) {
            var id = String(match.id);
            var key = matchScoreKey(match);

            next[id] = key;

            if (previous && key && previous[id] !== key) {
                changed = changed || {};
                changed[id] = true;
            }
        });

        state.matchScores = next;

        return changed;
    }

    /**
     * Карточка матча для публичных списков. Названия команд ведут на их страницы,
     * счёт — в детальный результат матча; клик по остальной части карточки тоже
     * открывает матч (data-action стоит и на самой карточке).
     *
     * Голы и карточки показываются под названием той команды, которая их получила:
     * у хозяев — слева, у гостей — справа. Так сразу видно, чей это гол или карточка.
     */
    function matchCard(match) {
        var teamA = L.findTeam(state.data.teams, match.teamA);
        var teamB = L.findTeam(state.data.teams, match.teamB);
        var score = match.finished
            ? '<span class="score-display">' + match.scoreA + ' : ' + match.scoreB + '</span>'
            : '<span class="text-dark-500 text-sm">против</span>';
        var marksA = teamMarks(match, match.teamA);
        var marksB = teamMarks(match, match.teamB);
        var fresh = state.freshMatchIds && state.freshMatchIds[String(match.id)] ? ' is-fresh' : '';

        return '' +
            '<article class="match-card ' + (match.finished ? 'finished' : 'upcoming') + fresh + '"' +
                ' data-action="match-public-open" data-id="' + match.id + '" title="Подробности матча">' +
                '<div class="flex items-center gap-2 sm:gap-3">' +
                    '<div class="flex-1 min-w-0">' +
                        teamLink(teamA, teamA ? teamA.name : 'Команда удалена', false, true) +
                        (marksA ? '<div class="match-side-marks">' + marksA + '</div>' : '') +
                    '</div>' +
                    '<a class="match-card-score" href="' + matchHash(match.id) + '"' +
                        ' data-action="match-public-open" data-id="' + match.id + '" title="Открыть матч">' + score + '</a>' +
                    '<div class="flex-1 min-w-0">' +
                        teamLink(teamB, teamB ? teamB.name : 'Команда удалена', true, true) +
                        (marksB ? '<div class="match-side-marks match-side-marks-away">' + marksB + '</div>' : '') +
                    '</div>' +
                '</div>' +
                '<div class="mt-2 text-xs text-dark-600 flex flex-wrap items-center gap-3">' +
                    matchWhenLine(match) +
                    statusPill(match) +
                    refereeLine(match) +
                '</div>' +
                // Кто не может играть из-за карточек: «Пропустят матч: Иванов А. (Спартак)»
                matchBanLine(match) +
            '</article>';
    }

    /**
     * Афиша ближайшего матча на главной — табло, а не билет: дата со статусом,
     * посекундный отсчёт до начала, команды и дисквалификации — под названием
     * своей команды, чтобы сразу было видно, кого теряет каждая из них.
     * Отсчёт (data-countdown-block) ведёт app.js: пока время начала не назначено,
     * плитки уступают место короткой строке словами («через 4 дня»).
     * Когда турнир доигран, та же афиша показывает последний матч со счётом —
     * главная не остаётся пустой.
     */
    function nextMatchCard(match) {
        var teamA = L.findTeam(state.data.teams, match.teamA);
        var teamB = L.findTeam(state.data.teams, match.teamB);
        var marksA = teamMarks(match, match.teamA);
        var marksB = teamMarks(match, match.teamB);
        var bans = L.matchSuspensions(state.data, match.id);
        var middle = match.finished
            ? '<span class="score-display">' + match.scoreA + ' : ' + match.scoreB + '</span>'
            : '<span class="next-match-vs">против</span>';

        return '' +
            '<article class="match-card next-match-card ' + (match.finished ? 'finished' : 'upcoming') + '"' +
                ' data-action="match-public-open" data-id="' + match.id + '" title="Подробности матча">' +
                '<div class="next-match-when">' +
                    matchWhenLine(match, false) +
                    statusPill(match) +
                    refereeLine(match) +
                '</div>' +
                '<div class="next-match-countdown is-empty" data-countdown-block data-id="' +
                    L.toInt(match.id) + '"></div>' +
                '<div class="next-match-line">' +
                    '<div class="next-match-side">' +
                        teamLink(teamA, teamA ? teamA.name : 'Команда удалена', false, false) +
                        (marksA ? '<div class="match-side-marks">' + marksA + '</div>' : '') +
                        nextMatchBans(teamBans(bans, match.teamA), match) +
                    '</div>' +
                    '<div class="next-match-middle">' + middle + '</div>' +
                    '<div class="next-match-side next-match-side-away">' +
                        teamLink(teamB, teamB ? teamB.name : 'Команда удалена', true, false) +
                        (marksB ? '<div class="match-side-marks match-side-marks-away">' + marksB + '</div>' : '') +
                        nextMatchBans(teamBans(bans, match.teamB), match) +
                    '</div>' +
                '</div>' +
            '</article>';
    }

    /** Дисквалифицированные игроки указанной команды: в афише стоят под её названием. */
    function teamBans(entries, teamId) {
        var id = L.toInt(teamId);

        return entries.filter(function (entry) {
            return entry.teamId === id;
        });
    }

    /**
     * Кто из игроков команды пропускает этот матч: имя с подсказкой о причине карточки.
     * Если дисквалификаций нет, строки нет вовсе — афиша не пугает зря.
     */
    function nextMatchBans(entries, match) {
        if (!entries.length) {
            return '';
        }

        var what = match.finished ? 'Пропустил матч: ' : 'Пропустит матч: ';

        return '<div class="next-match-bans">' + entries.map(function (entry) {
            return '<span class="next-match-ban" title="' + esc(what + banReasonText(entry)) + '">' +
                icon('card-red') + esc(entry.player) +
            '</span>';
        }).join('') + '</div>';
    }


    /**
     * Короткая сводка событий матча: голы, жёлтые и красные карточки (иконка и число).
     * markClass — набор классов: на публичных страницах .match-mark,
     * в списке админки — .admin-row-count.
     */
    function matchSummary(match, markClass) {
        return summaryMarks(Array.isArray(match.events) ? match.events : [], markClass);
    }

    /**
     * Имена классов отметок перечислены явно: Tailwind собирает только те классы,
     * которые целиком встречаются в исходниках, поэтому части имён не склеиваются.
     * Мяч у автогола тот же (i-ball), но красный: цвет задаёт класс owngoal.
     */
    var SUMMARY_CLASSES = {
        'match-mark': {
            goal: 'match-mark match-mark-goal',
            'own-goal': 'match-mark match-mark-owngoal',
            yellow: 'match-mark match-mark-yellow',
            red: 'match-mark match-mark-red'
        },
        'admin-row-count': {
            goal: 'admin-row-count admin-row-count-goal',
            'own-goal': 'admin-row-count admin-row-count-owngoal',
            yellow: 'admin-row-count admin-row-count-yellow',
            red: 'admin-row-count admin-row-count-red'
        }
    };

    /** Отметки событий матча: иконка и количество (нулевые не показываются). */
    function summaryMarks(events, markClass) {
        var classes = SUMMARY_CLASSES[markClass] || SUMMARY_CLASSES['match-mark'];
        var types = [
            { type: 'goal', icon: 'ball' },
            { type: 'own-goal', icon: 'ball' },
            { type: 'yellow', icon: 'card-yellow' },
            { type: 'red', icon: 'card-red' }
        ];

        return types.map(function (item) {
            var count = events.filter(function (event) {
                return event.type === item.type;
            }).length;

            return count
                ? '<span class="' + classes[item.type] + '">' + icon(item.icon) + count + '</span>'
                : '';
        }).join('');
    }

    /* ================================================================== */
    /* Дисквалификации: кто пропускает матч (жёлтые → красная, красная)    */
    /* ================================================================== */

    /**
     * Подробная причина дисквалификации: «4-я жёлтая карточка, получена 28.09.2026».
     * Показывается подсказкой к имени игрока — так строка списка остаётся короткой.
     */
    function banReasonText(entry) {
        if (entry.reasons) {
            return entry.reasons.map(banReasonText).filter(function (reason, index, reasons) {
                return reasons.indexOf(reason) === index;
            }).join('; ');
        }

        if (entry.reason === 'manual') {
            return 'Пропуск назначен вручную' + (entry.reasonNote ? ': ' + entry.reasonNote : '');
        }

        return entry.reasonText + (entry.date ? ', получена ' + L.formatDate(entry.date, 'numeric') : '');
    }

    /** Имена игроков, которые пропускают матч: «Иванов А. (Спартак)». */
    function banNames(entries) {
        return entries.map(function (entry) {
            return '<span class="ban-name" title="' + esc(banReasonText(entry)) + '">' + esc(entry.player) +
                ' <span class="ban-team">(' + esc(entry.teamName) + ')</span></span>';
        }).join('<span class="ban-sep">, </span>');
    }

    /**
     * Строка под карточкой матча: «Пропустят матч: …» (для прошедшего — «Пропустили матч»).
     * Если дисквалификаций нет, строка не выводится.
     */
    function matchBanLine(match) {
        var entries = L.matchSuspensions(state.data, match.id);

        if (!entries.length) {
            return '';
        }

        return '<div class="match-bans">' + icon('card-red') +
            '<span class="match-bans-title">' + (match.finished ? 'Пропустили матч:' : 'Пропустят матч:') + '</span> ' +
            banNames(entries) +
        '</div>';
    }

    /**
     * Блок «Дисквалификации» в детальном результате матча: кто пропускает,
     * по какой причине и какое правило сейчас действует.
     */
    function matchBanBlock(match) {
        var entries = L.matchSuspensions(state.data, match.id);
        var list = entries.length
            ? '<ul class="match-bans-list">' + entries.map(function (entry) {
                return '<li class="match-ban-item">' +
                    '<span class="match-ban-player">' + esc(entry.player) +
                        playerNumberBadge(entry.teamId, entry.player) + '</span>' +
                    '<span class="match-ban-team">' + esc(entry.teamName) + '</span>' +
                    '<span class="match-ban-reason">' + esc(banReasonText(entry)) + '</span>' +
                '</li>';
            }).join('') + '</ul>'
            : '<p class="match-bans-empty">' + (match.finished
                ? 'Никто из игроков этот матч не пропускал.'
                : 'Никто из игроков не пропускает этот матч.') + '</p>';

        return '<section class="match-bans-block">' +
            '<h3 class="match-bans-heading">' + icon('card-red') + 'Дисквалификации</h3>' +
            list +
            '<p class="match-bans-rule">' + esc(L.disciplineRuleText(state.data.settings)) + '</p>' +
        '</section>';
    }

    /* ================================================================== */
    /* Сортировка таблиц (кнопки в заголовках столбцов)                    */
    /* ================================================================== */

    /**
     * Заголовок столбца с кнопкой сортировки: нажатие упорядочивает таблицу,
     * повторное нажатие меняет направление. Активный столбец помечен стрелкой.
     */
    function sortHeader(table, key, label, options) {
        var opts = options || {};
        var sorting = state.sorting[table] || { key: '', dir: '' };
        var active = sorting.key === key;
        var dir = active ? sorting.dir : L.defaultSortDirection(key);
        var aria = active ? (sorting.dir === 'asc' ? 'ascending' : 'descending') : 'none';
        var what = opts.title || label;
        var hint = active
            ? 'Сейчас: ' + (sorting.dir === 'asc' ? 'по возрастанию' : 'по убыванию') +
                '. Нажмите, чтобы изменить порядок'
            : 'Сортировать по столбцу «' + what + '»';
        var arrow = active ? (sorting.dir === 'asc' ? '↑' : '↓') : '↕';

        return '<th scope="col" class="' + (opts.className || '') + '" aria-sort="' + aria + '">' +
            '<button type="button" class="sort-button' + (active ? ' is-active' : '') + '"' +
                ' data-action="sort" data-table="' + esc(table) + '" data-key="' + esc(key) + '"' +
                ' title="' + esc(hint) + '" aria-label="' + esc(what + ': ' + hint) + '">' +
                '<span class="sort-label">' + esc(label) + '</span>' +
                '<span class="sort-arrow" aria-hidden="true">' + arrow + '</span>' +
            '</button>' +
        '</th>';
    }

    /** Строки таблицы в выбранном порядке (столбец не выбран — исходный порядок). */
    function sortedRows(rows, table) {
        var sorting = state.sorting[table];

        if (!sorting || !sorting.key) {
            return rows;
        }

        return L.sortRows(rows, { key: sorting.key, dir: sorting.dir });
    }

    /** Переключает сортировку таблицы: тот же столбец — меняем направление. */
    function applySort(table, key) {
        var sorting = state.sorting[table];

        if (!sorting || !key) {
            return;
        }

        if (sorting.key === key) {
            sorting.dir = sorting.dir === 'asc' ? 'desc' : 'asc';
        } else {
            sorting.key = key;
            sorting.dir = L.defaultSortDirection(key);
        }

        if (table === 'scorers') {
            renderPlayers();
        } else if (table === 'allPlayers') {
            renderAllPlayers();
        } else if (table === 'squad') {
            renderTeams();
        }
    }

    function renderStandings() {
        var standings = L.computeStandings(state.data.teams, state.data.matches);
        var table = $('standings-table');
        var toggle = document.querySelector('[data-action="toggle-standings-columns"]');

        /* Компактный вид (телефон): только место, команда, игры, разница мячей и очки.
           Остальные показатели выводятся строкой под названием команды. */
        if (table) {
            table.classList.toggle('is-compact', state.standingsCompact);
        }

        if (toggle) {
            toggle.textContent = state.standingsCompact ? 'Все столбцы' : 'Основное';
        }

        $('standings-body').innerHTML = standings.map(function (row) {
            /* Подсветка призовой тройки: лидер — зелёный, 2 и 3 место — светло-жёлтый */
            var rowClass = row.place === 1 ? 'bg-primary-50' : (row.place <= 3 ? 'bg-amber-50' : '');
            var diffClass = row.goalDiff > 0 ? 'text-green-700' : (row.goalDiff < 0 ? 'text-red-700' : '');
            var detail = 'В ' + row.wins + ' · Н ' + row.draws + ' · П ' + row.losses +
                ' · Мячи ' + row.goalsFor + '–' + row.goalsAgainst;

            return '' +
                '<tr class="' + rowClass + '" data-action="team-public-open" data-id="' + row.id + '">' +
                    '<td class="num font-medium text-dark-600">' + row.place + '</td>' +
                    '<td class="cell-team">' +
                        '<button type="button" class="team-link" data-action="team-public-open" data-id="' + row.id +
                                '" title="Открыть страницу команды">' +
                            teamAvatar({ id: row.id, name: row.name }, { small: true }) +
                            '<span class="team-name font-medium">' + esc(row.name) + '</span>' +
                        '</button>' +
                        '<span class="row-detail">' + detail + '</span>' +
                    '</td>' +
                    '<td class="num">' + row.played + '</td>' +
                    '<td class="num text-green-700 col-optional">' + row.wins + '</td>' +
                    '<td class="num col-optional">' + row.draws + '</td>' +
                    '<td class="num text-red-700 col-optional">' + row.losses + '</td>' +
                    '<td class="num col-optional">' + row.goalsFor + '–' + row.goalsAgainst + '</td>' +
                    '<td class="num font-medium ' + diffClass + '">' + (row.goalDiff > 0 ? '+' : '') + row.goalDiff + '</td>' +
                    '<td class="num font-bold text-primary-900">' + row.points + '</td>' +
                '</tr>';
        }).join('');
    }

    function renderTeams() {
        var listView = $('team-list-view');
        var detailView = $('team-detail-view');
        var opened = L.findTeam(state.data.teams, state.publicTeamId);

        if (!opened) {
            state.publicTeamId = null;
        }

        if (listView) {
            listView.hidden = Boolean(opened);
        }

        if (detailView) {
            detailView.hidden = !opened;
        }

        // Открыта конкретная команда — показываем её страницу вместо списка
        if (opened) {
            renderPublicTeam(opened);
            return;
        }

        var searchInput = $('team-search');
        var query = (searchInput ? searchInput.value : '').trim().toLowerCase();
        var standings = L.computeStandings(state.data.teams, state.data.matches);
        var byId = {};

        standings.forEach(function (row) {
            byId[row.id] = row;
        });

        var teams = state.data.teams.filter(function (team) {
            return !query || String(team.name).toLowerCase().indexOf(query) !== -1;
        });

        if (!teams.length) {
            $('teams-grid').innerHTML = '<p class="empty-state card md:col-span-2 lg:col-span-3">' +
                (state.data.teams.length ? 'Команды не найдены' : 'Команды ещё не добавлены') + '</p>';
            return;
        }

        $('teams-grid').innerHTML = teams.map(function (team) {
            var row = byId[team.id] || { points: 0, played: 0, place: '—' };
            var players = (team.players || []).length
                ? team.players.map(function (player) {
                    return playerLink(team, player, {
                        className: 'chip chip-player',
                        innerHTML: playerAvatar(team.id, player, { small: true }) + esc(player) +
                            playerNumberBadge(team.id, player)
                    });
                }).join('')
                : '<span class="text-dark-500 text-xs">Состав не заполнен</span>';

            return '' +
                '<article class="card p-4" data-action="team-public-open" data-id="' + team.id + '">' +
                    '<div class="flex items-center gap-3 mb-3">' +
                        teamAvatar(team) +
                        '<div class="min-w-0 flex-1">' +
                            '<button type="button" class="team-link" data-action="team-public-open" data-id="' + team.id +
                                    '" title="Открыть страницу команды">' +
                                '<span class="team-name text-lg font-bold truncate">' + esc(team.name) + '</span>' +
                            '</button>' +
                            '<p class="text-xs text-dark-600">Место: ' + row.place + ' · Очки: ' + row.points +
                                ' · Игры: ' + row.played + '</p>' +
                        '</div>' +
                    '</div>' +
                    '<div class="border-t border-dark-200 pt-3">' +
                        '<p class="text-xs text-dark-500 uppercase mb-2">Игроки (' + (team.players || []).length + ')</p>' +
                        '<div class="flex flex-wrap gap-2">' + players + '</div>' +
                    '</div>' +
                '</article>';
        }).join('');
    }

    /**
     * Лучшие бомбардиры: голы по всем матчам турнира и отдельной колонкой — автоголы.
     * В список попадают те, кто забивал: и в чужие ворота, и в свои (иначе колонку
     * автоголов было бы видно только у тех, кто заодно забивал и обычные мячи).
     * Заголовки столбцов — кнопки сортировки, место считается по текущему порядку.
     */
    function renderPlayers() {
        var head = $('players-head');
        var body = $('players-body');

        if (!body) {
            return;
        }

        if (head) {
            head.innerHTML = '<tr>' +
                '<th class="num" scope="col" title="Место">#</th>' +
                sortHeader('scorers', 'player', 'Игрок') +
                sortHeader('scorers', 'teamName', 'Команда', { className: 'col-optional' }) +
                sortHeader('scorers', 'goals', 'Голы', { className: 'num', title: 'Забитые мячи' }) +
                sortHeader('scorers', 'ownGoals', 'Автоголы', {
                    className: 'num',
                    title: 'Автоголы: мячи в свои ворота'
                }) +
            '</tr>';
        }

        var rows = L.computePlayerStats(state.data);

        if (!rows.length) {
            body.innerHTML = '<tr><td colspan="5" class="empty-state">' +
                (state.data.matches.length
                    ? 'Голы и автоголы ещё не отмечены — их вносит администратор в карточке матча'
                    : 'Матчи ещё не добавлены') +
            '</td></tr>';
            return;
        }

        body.innerHTML = sortedRows(rows, 'scorers').map(function (row, index) {
            return '<tr>' +
                '<td class="num font-medium text-dark-600">' + (index + 1) + '</td>' +
                '<td class="cell-player">' +
                    playerLink(L.findTeam(state.data.teams, row.teamId), row.player, {
                        innerHTML: '<span class="player-line">' + playerAvatar(row.teamId, row.player, { small: true }) +
                            '<span class="player-name">' + esc(row.player) + '</span>' +
                            playerNumberBadge(row.teamId, row.player) + '</span>'
                    }) +
                    // На телефоне столбец «Команда» скрыт, и название выводится под именем
                    '<span class="row-detail">' +
                        teamLink(L.findTeam(state.data.teams, row.teamId), row.teamName, false, false) +
                    '</span>' +
                '</td>' +
                '<td class="col-optional">' +
                    teamLink(L.findTeam(state.data.teams, row.teamId), row.teamName, false, true) +
                '</td>' +
                '<td class="num player-goals">' + row.goals + '</td>' +
                // Ноль в автоголах не выделяем: красным подсвечиваются только те,
                // у кого мяч действительно побывал в своих воротах
                '<td class="num' + (row.ownGoals ? ' player-own-goals' : '') + '">' + row.ownGoals + '</td>' +
            '</tr>';
        }).join('');
    }

    /**
     * Страница «Все игроки»: имя, команда, голы и карточки по всем матчам.
     * Столбцы сортируются нажатием на заголовок.
     */
    function renderAllPlayers() {
        var head = $('all-players-head');
        var body = $('all-players-body');

        if (!body) {
            return;
        }

        if (head) {
            head.innerHTML = '<tr>' +
                sortHeader('allPlayers', 'player', 'Игрок') +
                // На телефоне столбец «Команда» скрыт (см. .col-optional в src/input.css)
                // вместе с ячейками — иначе заголовок держит место и сжимает имя игрока
                sortHeader('allPlayers', 'teamName', 'Команда', { className: 'col-optional' }) +
                sortHeader('allPlayers', 'goals', 'Г', { className: 'num', title: 'Забитые голы' }) +
                // Автоголы на телефоне тоже скрыты: столбик чисел забрал бы место у имени
                sortHeader('allPlayers', 'ownGoals', 'АГ', {
                    className: 'num col-optional',
                    title: 'Автоголы: мячи в свои ворота'
                }) +
                sortHeader('allPlayers', 'yellow', 'Ж', { className: 'num', title: 'Жёлтые карточки' }) +
                sortHeader('allPlayers', 'red', 'К', { className: 'num', title: 'Красные карточки' }) +
            '</tr>';
        }

        var rows = L.computeAllPlayers(state.data);

        if (!rows.length) {
            body.innerHTML = '<tr><td colspan="6" class="empty-state">Игроки ещё не добавлены — их вносит ' +
                'администратор в карточках команд</td></tr>';
            return;
        }

        body.innerHTML = sortedRows(rows, 'allPlayers').map(function (row) {
            var team = L.findTeam(state.data.teams, row.teamId);

            return '<tr>' +
                '<td class="cell-player">' +
                    playerLink(team, row.player, {
                        innerHTML: '<span class="player-line">' + playerAvatar(row.teamId, row.player, { small: true }) +
                            '<span class="player-name">' + esc(row.player) + '</span>' +
                            playerNumberBadge(row.teamId, row.player) + '</span>'
                    }) +
                    // На телефоне команда выводится под именем игрока
                    '<span class="row-detail">' + teamLink(team, row.teamName, false, false) + '</span>' +
                '</td>' +
                '<td class="col-optional">' + teamLink(team, row.teamName, false, true) + '</td>' +
                '<td class="num squad-goals">' + row.goals + '</td>' +
                '<td class="num col-optional" title="Автоголы: мячи в свои ворота">' + row.ownGoals + '</td>' +
                '<td class="num">' + row.yellow + '</td>' +
                '<td class="num">' + row.red + '</td>' +
            '</tr>';
        }).join('');
    }

    function renderMatches() {
        var listView = $('match-list-view');
        var detailView = $('match-detail-view');
        var match = findMatch(state.publicMatchId);

        if (!match) {
            state.publicMatchId = null;
        }

        if (listView) {
            listView.hidden = Boolean(match);
        }

        if (detailView) {
            detailView.hidden = !match;
        }

        // Открыт конкретный матч — показываем детальный результат вместо списка
        if (match) {
            renderPublicMatch(match);
            return;
        }

        var searchInput = $('match-search');
        var query = (searchInput ? searchInput.value : '').trim();
        var list = L.searchMatches(
            L.selectMatches(state.data.matches, state.matchesFilter),
            state.data.teams,
            query
        );

        qsa('[data-filter]').forEach(function (button) {
            button.classList.toggle('is-active', button.getAttribute('data-filter') === state.matchesFilter);
        });

        // Сколько матчей нашлось по запросу
        var found = $('matches-found');

        if (found) {
            found.textContent = query
                ? 'Найдено матчей: ' + list.length + ' из ' + state.data.matches.length + '.'
                : '';
        }

        $('matches-list').innerHTML = list.map(matchCard).join('') ||
            '<p class="empty-state card">' +
                (state.data.matches.length
                    ? (query
                        ? 'По запросу «' + esc(query) + '» матчей не найдено'
                        : 'По этому фильтру матчей нет')
                    : 'Матчи ещё не добавлены') +
            '</p>';
    }

    /** Хэш-адрес детального результата матча. */
    function matchHash(matchId) {
        return '#/match/' + L.toInt(matchId);
    }

    /** Открывает детальный результат матча: составы, голы и карточки. */
    function openPublicMatch(matchId) {
        var match = findMatch(matchId);

        if (!match) {
            return;
        }

        state.publicMatchId = L.toInt(match.id);
        applyRoute('matches', { matchId: state.publicMatchId, hash: matchHash(state.publicMatchId) });
    }

    /** Возвращает список матчей (закрывает детальный результат). */
    function closePublicMatch() {
        state.publicMatchId = null;
        applyRoute('matches', { matchId: null, hash: '#/matches' });
    }

    /** Хэш-адрес страницы команды. */
    function teamHash(teamId) {
        return '#/team/' + L.toInt(teamId);
    }

    /** Открывает страницу команды: статистика, состав с фото и матчи. */
    function openPublicTeam(teamId) {
        var team = L.findTeam(state.data.teams, teamId);

        if (!team) {
            return;
        }

        // У каждой команды состав открывается заново — свёрнутым
        state.squadTeamId = null;

        applyRoute('teams', { teamId: L.toInt(team.id), hash: teamHash(team.id) });
    }

    /** Раскрывает или сворачивает состав на странице команды. */
    function toggleTeamSquad(teamId) {
        var id = L.toInt(teamId);

        if (id === null) {
            return;
        }

        state.squadTeamId = state.squadTeamId === id ? null : id;
        renderTeams();
    }

    /** Возвращает список команд (закрывает страницу команды). */
    function closePublicTeam() {
        state.publicTeamId = null;
        applyRoute('teams', { teamId: null, hash: '#/teams' });
    }

    /** Плитка со значением для страницы команды; hint — расшифровка (подсказка и озвучка). */
    function statBox(label, value, hint) {
        return '<div class="stat-box"' + (hint ? ' title="' + esc(hint) + '"' : '') + '>' +
            '<div class="stat-value">' + esc(String(value)) + '</div>' +
            '<p class="stat-label">' + esc(label) +
                (hint ? '<span class="sr-only"> — ' + esc(hint.toLowerCase()) + '</span>' : '') +
            '</p>' +
        '</div>';
    }

    /**
     * Блок фотографий команды: миниатюры. Нажатие открывает снимок на весь экран,
     * там же можно листать остальные. Если фотографий нет, блок не выводится.
     */
    function teamImagesBlock(team) {
        var paths = L.getTeamImages(state.data, team.id);
        var urls = teamImageUrls(team.id);

        if (!paths.length) {
            return '';
        }

        return '<h3 class="text-xs font-bold uppercase tracking-wide text-dark-600 mb-2">Фотографии' +
                (paths.length > 1 ? ' (' + paths.length + ')' : '') + '</h3>' +
            '<div class="team-gallery mb-6">' + urls.map(function (url, index) {
                return '<button type="button" class="team-gallery-item" data-action="image-open"' +
                        ' data-team="' + L.toInt(team.id) + '" data-index="' + index + '"' +
                        ' title="Открыть фотографию на весь экран">' +
                    photoImage(url, {
                        className: 'team-gallery-photo',
                        path: paths[index],
                        fallbackClass: 'team-gallery-photo team-gallery-broken',
                        fallbackText: 'Фото ещё не появилось на сайте'
                    }) +
                '</button>';
            }).join('') + '</div>';
    }

    /** Данные одного игрока заявки: имя и статистика по матчам. */
    function squadRowData(team, player) {
        var stats = L.playerStats(state.data, team.id, player);

        return {
            player: player,
            goals: stats.goals,
            ownGoals: stats.ownGoals,
            yellow: stats.yellow,
            red: stats.red
        };
    }

    /** Строка состава: игрок (ссылка на карточку) и статистика. */
    function squadListRow(team, row) {
        var player = row.player;

        return '<tr>' +
            '<td class="cell-player">' +
                playerLink(team, player, {
                    innerHTML: '<span class="player-line">' + playerAvatar(team.id, player, { small: true }) +
                        '<span class="player-name">' + esc(player) + '</span>' +
                        playerNumberBadge(team.id, player) + '</span>'
                }) +
            '</td>' +
            '<td class="num squad-goals" title="Забитые голы">' + row.goals + '</td>' +
            '<td class="num col-optional" title="Автоголы: мячи в свои ворота">' + row.ownGoals + '</td>' +
            '<td class="num" title="Жёлтые карточки">' + row.yellow + '</td>' +
            '<td class="num" title="Красные карточки">' + row.red + '</td>' +
        '</tr>';
    }

    /**
     * Состав команды: свёрнутый блок-кнопка «Состав», по нажатию раскрывается список
     * столбиком — имя, забитые голы, автоголы, жёлтые и красные карточки.
     * Имя игрока — ссылка на его карточку, заголовки столбцов сортируют список.
     */
    function teamSquadBlock(team) {
        var players = team.players || [];
        var open = state.squadTeamId === L.toInt(team.id);

        if (!players.length) {
            return '<h3 class="text-xs font-bold uppercase tracking-wide text-dark-600 mb-2">Состав</h3>' +
                '<p class="text-dark-500 text-sm mb-6">Состав не заполнен</p>';
        }

        var rows = sortedRows(players.map(function (player) {
            return squadRowData(team, player);
        }), 'squad');

        var table = rows.map(function (row) {
            return squadListRow(team, row);
        }).join('');

        return '<button type="button" class="squad-toggle" data-action="squad-toggle" data-team="' + L.toInt(team.id) +
                '" aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="team-squad">' +
                icon('users') +
                '<span class="squad-toggle-title">Состав</span>' +
                '<span class="squad-toggle-count">' + players.length + '</span>' +
                '<span class="squad-toggle-action">' + (open ? 'Скрыть' : 'Показать') + '</span>' +
                '<span class="squad-toggle-arrow' + (open ? ' is-open' : '') + '" aria-hidden="true">' +
                    icon('back') + '</span>' +
            '</button>' +
            '<div id="team-squad" class="squad-block mb-6"' + (open ? '' : ' hidden') + '>' +
                '<table class="data-table squad-table players-table">' +
                    '<thead>' +
                        '<tr>' +
                            sortHeader('squad', 'player', 'Игрок') +
                            sortHeader('squad', 'goals', 'Г', { className: 'num', title: 'Забитые голы' }) +
                            // Автоголы на телефоне скрыты: иначе столбик чисел сжимает имя игрока
                            sortHeader('squad', 'ownGoals', 'АГ', {
                                className: 'num col-optional',
                                title: 'Автоголы: мячи в свои ворота'
                            }) +
                            sortHeader('squad', 'yellow', 'Ж', { className: 'num', title: 'Жёлтые карточки' }) +
                            sortHeader('squad', 'red', 'К', { className: 'num', title: 'Красные карточки' }) +
                        '</tr>' +
                    '</thead>' +
                    '<tbody>' + table + '</tbody>' +
                '</table>' +
            '</div>';
    }

    /** Страница команды: статистика в турнире, состав и все её матчи. */
    function renderPublicTeam(team) {
        var box = $('team-detail');

        if (!box) {
            return;
        }

        var row = null;

        L.computeStandings(state.data.teams, state.data.matches).forEach(function (item) {
            if (item.id === L.toInt(team.id)) {
                row = item;
            }
        });

        var matches = L.teamMatches(state.data.matches, team.id);
        var diff = row ? (row.goalDiff > 0 ? '+' : '') + row.goalDiff : '0';

        box.innerHTML =
            '<div class="flex items-center gap-3 flex-wrap mb-4">' +
                teamAvatar(team, { big: true }) +
                '<div class="min-w-0">' +
                    '<h2 class="font-bold text-lg sm:text-xl break-words">' + esc(team.name) + '</h2>' +
                    '<p class="text-xs text-dark-600">Игроков в заявке: ' + (team.players || []).length + '</p>' +
                '</div>' +
                /* Возврат к списку команд: кнопка живёт справа от названия, внутри карточки,
                   поэтому всегда на виду — и на тёмной шапке «Афиши», и на бумаге обычного вида.
                   На узком экране длинное название не режем: кнопка переносится на строку ниже. */
                '<button type="button" class="btn btn-sm btn-ghost ml-auto shrink-0" data-action="team-public-back">' +
                    icon('back') + 'Все команды</button>' +
            '</div>' +
            '<div class="grid grid-cols-3 sm:grid-cols-5 gap-3 mb-3">' +
                statBox('Место', row ? row.place : '—', 'Место в турнирной таблице') +
                statBox('Очки', row ? row.points : 0, 'Набранные очки') +
                statBox('Игры', row ? row.played : 0, 'Сыгранные матчи') +
                statBox('ГЗ', row ? row.goalsFor : 0, 'Голов забито') +
                statBox('ГП', row ? row.goalsAgainst : 0, 'Голов пропущено') +
            '</div>' +
            '<p class="text-xs text-dark-600 mb-5">' +
                (row
                    ? 'Победы: ' + row.wins + ' · Ничьи: ' + row.draws + ' · Поражения: ' + row.losses +
                        ' · Разница мячей: ' + diff
                    : 'Команда ещё не играла') +
            '</p>' +
            teamImagesBlock(team) +
            teamSquadBlock(team) +
            '<h3 class="text-xs font-bold uppercase tracking-wide text-dark-600 mb-2">Матчи команды</h3>' +
            '<div class="space-y-3">' + (matches.length
                ? matches.map(matchCard).join('')
                : '<p class="empty-state">Матчей ещё не было</p>') + '</div>';
    }

    /* ------------------------------------------------------------------ */
    /* Карточка игрока: фото, игровой номер и принадлежность               */
    /* ------------------------------------------------------------------ */

    /** Хэш-адрес карточки игрока: команда и номер в заявке. */
    function playerHash(teamId, index) {
        return '#/player/' + L.toInt(teamId) + '/' + L.toInt(index);
    }

    /** Открытый игрок: команда и номер в заявке (null — карточка не открыта). */
    function openedPlayer() {
        var team = L.findTeam(state.data.teams, state.publicPlayerTeamId);
        var index = L.toInt(state.publicPlayerIndex);

        if (!team || index === null) {
            return null;
        }

        var player = (team.players || [])[index];

        return player ? { team: team, index: index, player: player } : null;
    }

    /** Открывает карточку игрока (со своим адресом, ссылкой можно поделиться). */
    function openPublicPlayer(teamId, index) {
        var team = L.findTeam(state.data.teams, teamId);
        var number = L.toInt(index);

        if (!team || number === null || !(team.players || [])[number]) {
            return;
        }

        applyRoute('player', {
            playerTeamId: L.toInt(team.id),
            playerIndex: number,
            hash: playerHash(team.id, number)
        });
    }

    /** Карточка игрока: крупное фото, команда, игровой номер, принадлежность и статистика. */
    function renderPlayerCard() {
        var box = $('player-card');

        if (!box) {
            return;
        }

        var opened = openedPlayer();

        if (!opened) {
            box.innerHTML =
                '<p class="empty-state">Игрок не найден — возможно, состав команды изменился.</p>' +
                '<button type="button" class="btn btn-sm btn-ghost mt-3" data-action="team-public-back">' +
                    icon('back') + 'К списку команд</button>';
            return;
        }

        var info = L.getPlayerInfo(state.data, opened.team.id, opened.player);
        var stats = L.playerStats(state.data, opened.team.id, opened.player);

        box.innerHTML =
            '<div class="player-card-head">' +
                playerAvatar(opened.team.id, opened.player, { detail: true }) +
                '<div class="min-w-0 flex-1">' +
                    '<h2 class="flex items-center gap-2 font-bold text-xl mb-1">' + esc(opened.player) +
                        playerNumberBadge(opened.team.id, opened.player, { className: 'player-number-lg' }) + '</h2>' +
                    '<div class="player-card-team mb-2">' +
                        teamLink(opened.team, opened.team.name, false, true) + '</div>' +
                    '<p class="text-sm text-dark-600">В турнире: голы — ' +
                        '<span class="font-medium text-dark-800">' + stats.goals + '</span>, автоголы — ' +
                        '<span class="font-medium text-dark-800">' + stats.ownGoals + '</span>, жёлтые — ' +
                        '<span class="font-medium text-dark-800">' + stats.yellow + '</span>, красные — ' +
                        '<span class="font-medium text-dark-800">' + stats.red + '</span></p>' +
                '</div>' +
            '</div>' +
            '<div class="player-note">' +
                '<p class="player-card-label">Принадлежность</p>' +
                '<p class="player-note-text">' +
                    (info.note ? esc(info.note) : '<span class="text-dark-500">не указана</span>') + '</p>' +
            '</div>';
    }

    /* ------------------------------------------------------------------ */
    /* Просмотр фотографии на весь экран                                   */
    /* ------------------------------------------------------------------ */

    /** Список фотографий открытого просмотра (пустой — просмотр закрыт). */
    function viewerImages() {
        return state.imageViewer ? teamImageUrls(state.imageViewer.teamId) : [];
    }

    /**
     * Рисует полноэкранный просмотр: фото, подпись и стрелки (если фотографий несколько).
     * В просмотре используется тот же файл, что и в миниатюре, — то есть полный размер
     * (до galleryMaxSize по длинной стороне), без повторного сжатия и потери чёткости.
     */
    function renderImageViewer() {
        var box = $('image-viewer');

        if (!box) {
            return;
        }

        var images = viewerImages();
        var index = state.imageViewer ? state.imageViewer.index : 0;
        var url = images[index] || '';

        if (!url) {
            state.imageViewer = null;
            box.hidden = true;
            document.body.classList.remove('viewer-open');
            return;
        }

        var team = L.findTeam(state.data.teams, state.imageViewer.teamId);
        var paths = L.getTeamImages(state.data, state.imageViewer.teamId);
        var photo = $('image-viewer-photo');
        var caption = $('image-viewer-caption');
        var multiple = images.length > 1;

        box.hidden = false;
        document.body.classList.add('viewer-open');

        if (photo) {
            photo.classList.add('photo-retry');
            photo.setAttribute('data-photo-path', paths[index] || '');
            photo.setAttribute('data-fallback-class', 'image-viewer-photo image-viewer-broken');
            photo.setAttribute('data-fallback-text', 'Фото ещё не появилось на сайте');
            photo.setAttribute('src', url);
            photo.setAttribute('alt', 'Фотография команды ' + (team ? team.name : ''));
        }

        if (caption) {
            caption.textContent = (team ? team.name : '') +
                (multiple ? ' · ' + (index + 1) + ' из ' + images.length : '');
        }

        qsa('#image-viewer .image-viewer-nav').forEach(function (button) {
            button.hidden = !multiple;
        });
    }

    /** Открывает фотографию команды на весь экран (зумом из миниатюры, если можно). */
    function openTeamImageViewer(teamId, index, source) {
        var images = teamImageUrls(teamId);
        var number = L.toInt(index);

        if (!images.length || number === null || !images[number]) {
            return;
        }

        // Место миниатюры запоминаем до открытия: из него «вырастает» фото
        var from = source && typeof source.getBoundingClientRect === 'function'
            ? source.getBoundingClientRect()
            : null;

        state.imageViewer = { teamId: L.toInt(teamId), index: number };
        state.imageViewerFocus = document.activeElement;

        renderImageViewer();
        zoomViewerFrom(from);

        var close = document.querySelector('#image-viewer [data-action="image-close"]');

        if (close && typeof close.focus === 'function') {
            close.focus();
        }
    }

    /**
     * Просмотр «вырастает» из миниатюры: фото начинается там, где стоял снимок,
     * и плавно занимает полный размер; затемнение проявляется вместе с ним.
     * Картинка берётся из кэша, но декодируется не мгновенно, поэтому до старта
     * зума фото не показываем — иначе оно мелькнёт в полном размере.
     * Если движение отключено или что-то не готово — просто показываем как есть.
     */
    function zoomViewerFrom(from) {
        var photo = $('image-viewer-photo');

        if (!from || !from.width || !photo || typeof photo.animate !== 'function' || !motionAllowed()) {
            return;
        }

        var started = false;

        function show() {
            photo.style.opacity = '';
        }

        function start() {
            if (started) {
                return;
            }

            started = true;
            show();

            var to = photo.getBoundingClientRect();

            if (!to.width || !to.height) {
                return;
            }

            var scale = from.width / to.width;
            var dx = (from.left + from.width / 2) - (to.left + to.width / 2);
            var dy = (from.top + from.height / 2) - (to.top + to.height / 2);

            photo.animate([
                { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + scale + ')', opacity: 0.4 },
                { transform: 'none', opacity: 1 }
            ], { duration: MOTION.slow, easing: 'cubic-bezier(.2,.7,.3,1)' });

            var backdrop = document.querySelector('#image-viewer .image-viewer-backdrop');

            if (backdrop && typeof backdrop.animate === 'function') {
                backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.normal, easing: 'ease-out' });
            }
        }

        photo.style.opacity = '0';
        window.setTimeout(show, MOTION.slow + 200); // страховка: фото покажется в любом случае

        if (photo.complete && photo.naturalWidth) {
            start();
            return;
        }

        if (typeof photo.decode === 'function') {
            photo.decode().then(start).catch(show);
            return;
        }

        photo.addEventListener('load', start, { once: true });
    }

    /** Закрывает просмотр фотографии и возвращает фокус на страницу. */
    function closeTeamImageViewer() {
        var previous = state.imageViewerFocus;
        var box = $('image-viewer');
        var photo = $('image-viewer-photo');
        var done = false;

        function finish() {
            if (done) {
                return;
            }

            done = true;
            renderImageViewer();

            if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
                previous.focus();
            }
        }

        state.imageViewer = null;
        state.imageViewerFocus = null;

        // Сначала коротко даём фото уйти, и только потом прячем слой
        if (box && !box.hidden && photo && typeof photo.animate === 'function' && motionAllowed()) {
            photo.animate([
                { transform: 'none', opacity: 1 },
                { transform: 'scale(0.94)', opacity: 0 }
            ], { duration: MOTION.quick, easing: 'ease-in' }).onfinish = finish;

            // Страховка: если анимацию прервали, слой всё равно закрывается
            window.setTimeout(finish, MOTION.quick + 240);
            return;
        }

        finish();
    }

    /** Листает фотографии по кругу (если их несколько). */
    function stepTeamImageViewer(delta) {
        var images = viewerImages();

        if (!state.imageViewer || images.length < 2) {
            return;
        }

        var count = images.length;

        state.imageViewer.index = ((state.imageViewer.index + delta) % count + count) % count;
        renderImageViewer();
        slideViewerPhoto(delta);
    }

    /** Новое фото въезжает со стороны, в которую листаем. */
    function slideViewerPhoto(delta) {
        var photo = $('image-viewer-photo');

        if (!photo || typeof photo.animate !== 'function' || !motionAllowed()) {
            return;
        }

        if (!photo.complete || !photo.naturalWidth) {
            return;
        }

        photo.animate([
            { transform: 'translateX(' + (delta > 0 ? 48 : -48) + 'px)', opacity: 0 },
            { transform: 'none', opacity: 1 }
        ], { duration: MOTION.normal, easing: 'cubic-bezier(.2,.7,.3,1)' });
    }

    /**
     * Строка игрока в публичном составе: голы, автоголы, жёлтая и красная карточки.
     * Автогол стоит здесь же, у своего игрока, но красным мячом: сам цвет и говорит,
     * что игрок отметился в свои ворота.
     */
    function squadRow(match, teamId, player) {
        var goals = L.playerEventCount(match.events, teamId, player, 'goal');
        var ownGoals = L.playerEventCount(match.events, teamId, player, 'own-goal');
        var yellow = L.playerEventCount(match.events, teamId, player, 'yellow');
        var red = L.playerEventCount(match.events, teamId, player, 'red');
        var marks = '';

        if (goals) {
            marks += '<span class="squad-mark squad-mark-goal">' + icon('ball') + goals + '</span>';
        }

        if (ownGoals) {
            marks += '<span class="squad-mark squad-mark-owngoal" title="Автогол: мяч в свои ворота">' +
                icon('ball') + ownGoals + '</span>';
        }

        if (yellow) {
            marks += '<span class="squad-mark squad-mark-yellow">' + icon('card-yellow') + yellow + '</span>';
        }

        if (red) {
            marks += '<span class="squad-mark squad-mark-red">' + icon('card-red') + red + '</span>';
        }

        return '<div class="squad-row">' +
            playerLink(L.findTeam(state.data.teams, L.toInt(teamId)), player, {
                className: 'squad-player',
                innerHTML: playerAvatar(teamId, player, { small: true }) +
                    '<span class="squad-name">' + esc(player) + '</span>' +
                    playerNumberBadge(teamId, player)
            }) +
            (marks ? '<span class="squad-marks">' + marks + '</span>' : '') +
        '</div>';
    }

    /** Колонка команды в детальном результате: кто играл, кто забил, у кого карточки. */
    function squadColumn(match, team, teamId, teamName) {
        var players = L.matchSquad(team, match.events, teamId);
        var rows = players.length
            ? players.map(function (player) {
                return squadRow(match, teamId, player);
            }).join('')
            : '<p class="text-dark-500 text-sm">Состав не заполнен</p>';

        return '<section class="squad-column">' +
            '<h3 class="squad-team">' +
                (team
                    ? '<a class="team-name" href="' + teamHash(team.id) + '" data-action="team-public-open" data-id="' +
                        L.toInt(team.id) + '" title="Открыть страницу команды">' + esc(teamName) + '</a>'
                    : esc(teamName)) +
            '</h3>' +
            rows +
        '</section>';
    }

    /** Название команды в детальном результате: ссылка на страницу команды. */
    function matchDetailTeam(team, name, reverse) {
        var badge = team ? teamAvatar(team, { small: true }) : '';
        var label = '<span class="match-detail-name">' + esc(name) + '</span>';
        var content = reverse ? label + badge : badge + label;

        if (!team) {
            return '<span class="match-detail-team">' + content + '</span>';
        }

        return '<a class="match-detail-team" href="' + teamHash(team.id) + '" data-action="team-public-open" data-id="' +
            L.toInt(team.id) + '" title="Открыть страницу команды">' + content + '</a>';
    }

    /** Судья матча: строка для карточки матча, афиши и детального результата. */
    function refereeLine(match, extraClass) {
        if (!match || !match.referee) {
            return '';
        }

        return '<span class="inline-flex items-center gap-1' + (extraClass ? ' ' + extraClass : '') +
            '" title="Судья матча">' + icon('person') + 'Судья: ' + esc(match.referee) + '</span>';
    }

    /** Детальный результат матча для посетителей сайта. */
    function renderPublicMatch(match) {
        var box = $('match-detail');

        if (!box) {
            return;
        }

        var teamA = L.findTeam(state.data.teams, match.teamA);
        var teamB = L.findTeam(state.data.teams, match.teamB);
        var nameA = teamA ? teamA.name : 'Команда удалена';
        var nameB = teamB ? teamB.name : 'Команда удалена';
        var events = Array.isArray(match.events) ? match.events : [];
        var hint = L.isFinished(match)
            ? 'Записано голов: ' + L.countMatchGoals(match.events) + ' из ' + (match.scoreA + match.scoreB) +
                ' — зелёный мяч отмечает гол, красный — автогол, прямоугольники — жёлтую и красную карточки.'
            : (events.length
                ? 'Счёт ещё не сохранён — отметки внесены заранее.'
                : 'Матч ещё не сыгран: счёт, голы и карточки появятся после матча.');
        box.innerHTML =
            '<div class="flex flex-wrap items-center justify-between gap-2 mb-3">' +
                '<span class="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dark-600">' +
                    '<span class="inline-flex items-center gap-1">' + icon('calendar') +
                        esc(L.formatMatchWhen(match, 'long')) + '</span>' +
                    refereeLine(match) +
                '</span>' +
                statusPill(match) +
            '</div>' +
            '<div class="match-detail-score">' +
                matchDetailTeam(teamA, nameA, false) +
                (match.finished
                    ? '<span class="score-display">' + match.scoreA + ' : ' + match.scoreB + '</span>'
                    : '<span class="text-dark-500 text-sm">против</span>') +
                matchDetailTeam(teamB, nameB, true) +
            '</div>' +
            '<p class="match-detail-hint">' + esc(hint) + '</p>' +
            matchBanBlock(match) +
            '<div class="match-detail-squads">' +
                squadColumn(match, teamA, match.teamA, nameA) +
                squadColumn(match, teamB, match.teamB, nameB) +
            '</div>';
    }

    /** Полная перерисовка всех страниц (публичных и админских). */
    function renderAll() {
        // Оформление (класс theme-afisha на <body>) применяем первым:
        // от него зависят стили всех блоков ниже
        applyTheme();
        // Свежий результат: счёт, изменившийся с прошлой отрисовки, подсветим «лампой»
        state.freshMatchIds = changedMatchIds();
        renderSiteHead();
        renderHome();
        renderStandings();
        renderTeams();
        renderMatches();
        renderPlayers();
        renderAllPlayers();
        renderPlayerCard();
        renderImageViewer();
        renderAdmin();
    }

    /* ================================================================== */
    /* Админ-панель: сводка, команды, матчи, игроки                       */
    /* ================================================================== */

    function renderAdmin() {
        renderAdminSummary();
        renderAdminTabs();
        renderAdminTeams();
        renderAdminMatches();
        renderAdminPlayers();
        renderAdminPlayerInfo();
        renderAdminPlayerBan();
        renderDisciplineRule();
        renderThemeControls();
        fillAdminSelects();
    }

    /* ================================================================== */
    /* Разделы админ-панели «Команды» и «Матчи»                           */
    /* ================================================================== */

    /** Доступные разделы админки (кнопки-вкладки в шапке панели). */
    var ADMIN_TABS = { teams: true, matches: true };
    var DEFAULT_ADMIN_TAB = 'teams';

    /**
     * Показывает выбранный раздел и подсвечивает его кнопку:
     * неактивные разделы скрываются, у активной кнопки появляется aria-selected.
     */
    function renderAdminTabs() {
        qsa('[data-admin-tab]').forEach(function (button) {
            var isActive = button.getAttribute('data-admin-tab') === state.adminTab;

            button.setAttribute('aria-selected', isActive ? 'true' : 'false');
            button.tabIndex = isActive ? 0 : -1;
            button.classList.toggle('btn-primary', isActive);
            button.classList.toggle('btn-ghost', !isActive);
        });

        qsa('[data-admin-tabpanel]').forEach(function (panel) {
            panel.hidden = panel.getAttribute('data-admin-tabpanel') !== state.adminTab;
        });
    }

    /**
     * Переключение раздела админки.
     * options.focus — перевести фокус на кнопку раздела (навигация стрелками).
     */
    function showAdminTab(tab, options) {
        var opts = options || {};

        state.adminTab = ADMIN_TABS[tab] ? tab : DEFAULT_ADMIN_TAB;
        renderAdminTabs();

        if (opts.focus) {
            var active = qsa('[data-admin-tab]').filter(function (button) {
                return button.getAttribute('data-admin-tab') === state.adminTab;
            })[0];

            if (active && typeof active.focus === 'function') {
                active.focus();
            }
        }

        if (opts.scroll !== false && typeof window.scrollTo === 'function') {
            window.scrollTo(0, 0);
        }
    }

    /** Сводные карточки админки. */
    function renderAdminSummary() {
        var container = $('admin-summary');

        if (!container) {
            return;
        }

        var stats = L.getStats(state.data);

        container.innerHTML = [
            { label: 'Команд', value: stats.teams },
            { label: 'Матчей', value: stats.matches },
            { label: 'Игроков', value: stats.players },
            { label: 'Завершено', value: stats.finished },
            { label: 'Голов', value: stats.goals }
        ].map(function (item) {
            return '<div class="admin-card text-center">' +
                '<div class="text-2xl font-bold text-white">' + item.value + '</div>' +
                '<div class="admin-hint uppercase tracking-wide mt-1">' + esc(item.label) + '</div>' +
            '</div>';
        }).join('');
    }

    /**
     * Раздел «Команды»: список кликабельных команд либо карточка выбранной команды
     * (состав, добавление игрока, переименование и удаление команды).
     */
    function renderAdminTeams() {
        var listView = $('admin-team-list-view');
        var teamView = $('admin-team-view');
        var list = $('admin-teams-list');
        var team = L.findTeam(state.data.teams, state.selectedTeamId);

        if (!team) {
            state.selectedTeamId = null;
        }

        if (listView) {
            listView.hidden = Boolean(team);
        }

        if (teamView) {
            teamView.hidden = !team;
        }

        if (!list) {
            return;
        }

        if (!state.data.teams.length) {
            list.innerHTML = '<p class="admin-hint py-4">Команды ещё не добавлены — добавьте первую ниже.</p>';
            return;
        }

        list.innerHTML = state.data.teams.map(function (item) {
            var playersCount = (item.players || []).length;
            var matchesCount = state.data.matches.filter(function (match) {
                return L.toInt(match.teamA) === item.id || L.toInt(match.teamB) === item.id;
            }).length;

            return '<button type="button" class="admin-row" data-action="team-open" data-id="' + item.id + '">' +
                '<span class="flex items-center gap-3 min-w-0">' + teamAvatar(item, { small: true }) +
                    '<span class="font-medium truncate">' + esc(item.name) + '</span>' +
                '</span>' +
                '<span class="admin-row-meta">' +
                    '<span class="admin-row-count">' + icon('users') + playersCount + '</span>' +
                    '<span class="admin-row-count">' + icon('calendar') + matchesCount + '</span>' +
                    icon('back', 'admin-row-arrow') +
                '</span>' +
            '</button>';
        }).join('');

        renderAdminTeamCard(team);
    }

    /**
     * Эмблема команды в админке: превью, загрузка файла и удаление.
     * Фото сжимается в браузере и уходит файлом в репозиторий (см. uploadTeamPhoto).
     */
    function renderAdminTeamPhoto(team) {
        var box = $('admin-team-photo');

        if (!box || !team) {
            return;
        }

        var busy = !!state.photoBusy && state.photoBusy.kind === 'team' &&
            state.photoBusy.teamId === L.toInt(team.id);
        var photo = hasTeamPhoto(team.id);
        var label = photo ? 'Заменить эмблему' : 'Загрузить эмблему';

        box.innerHTML =
            teamAvatar(team, { big: true }) +
            (busy
                ? '<span class="admin-hint">Загружаю эмблему…</span>'
                : '<label class="btn btn-sm btn-ghost" title="' + esc(label) + '">' +
                    icon('photo') + esc(label) +
                    '<input type="file" class="sr-only" accept="image/*" data-photo-kind="team"' +
                        ' data-photo-team="' + L.toInt(team.id) + '" aria-label="' + esc(label + ': ' + team.name) + '">' +
                '</label>') +
            (photo && !busy
                ? '<button type="button" class="btn btn-sm btn-ghost" data-action="team-photo-remove" data-id="' +
                    L.toInt(team.id) + '" title="Убрать эмблему">' + icon('photo-off') + 'Убрать фото</button>'
                : '') +
            '<span class="admin-hint">Эмблема видна в таблице, в списках и на странице команды</span>';
    }

    /**
     * Фотографии команды в админке: миниатюры с кнопкой «убрать» и загрузка
     * (можно выбрать сразу несколько файлов). Показывается в карточке команды.
     */
    function renderAdminTeamImages(team) {
        var box = $('admin-team-images');

        if (!box || !team) {
            return;
        }

        var paths = L.getTeamImages(state.data, team.id);
        var left = L.teamImagesLeft(state.data, team.id);
        var busy = !!state.photoBusy && state.photoBusy.kind === 'team-image' &&
            state.photoBusy.teamId === L.toInt(team.id);
        var limit = Number(PHOTO.galleryMaxSize) || 1920;

        var thumbs = paths.map(function (path, index) {
            var url = state.photoPreviews[path] || path;

            return '<figure class="admin-gallery-item">' +
                '<img class="admin-gallery-photo photo-retry" src="' + esc(url) + '" alt="" loading="lazy"' +
                    ' data-photo-path="' + esc(path) + '"' +
                    ' data-fallback-class="admin-gallery-photo admin-gallery-broken"' +
                    ' data-fallback-text="Фото ещё не на сайте">' +
                '<button type="button" class="admin-gallery-remove" data-action="team-image-remove"' +
                    ' data-team="' + L.toInt(team.id) + '" data-index="' + index + '"' +
                    ' title="Убрать фотографию">' + icon('photo-off') + '</button>' +
            '</figure>';
        }).join('');

        var controls = '';

        if (busy) {
            controls = '<p class="admin-hint">Загружаю фотографии…</p>';
        } else if (left > 0) {
            controls = '<label class="btn btn-sm btn-ghost" title="Добавить фотографии команды">' + icon('photo') +
                'Добавить фотографии' +
                '<input type="file" class="sr-only" accept="image/*" multiple data-photo-kind="team-image"' +
                    ' data-photo-team="' + L.toInt(team.id) + '"' +
                    ' aria-label="Добавить фотографии команды ' + esc(team.name) + '">' +
            '</label>';
        } else {
            controls = '<p class="admin-hint">Достигнут предел: ' + CONFIG.maxTeamImages +
                ' фотографий — уберите лишние, чтобы добавить другие</p>';
        }

        box.innerHTML =
            '<h3 class="admin-title">' + icon('photo') + 'Фотографии команды' +
                (paths.length ? ' (' + paths.length + ' из ' + CONFIG.maxTeamImages + ')' : '') + '</h3>' +
            '<p class="admin-hint mb-3">До ' + CONFIG.maxTeamImages + ' фотографий: они видны на странице команды, ' +
                'а нажатие открывает снимок на весь экран. Фото сжимается в браузере — пропорции сохраняются, ' +
                'длинная сторона до ' + limit + ' px, поэтому картинка остаётся чёткой.</p>' +
            (thumbs ? '<div class="admin-gallery mb-3">' + thumbs + '</div>' : '') +
            controls;
    }

    /** Шапка карточки команды: название и действия «переименовать» / «удалить». */
    function renderAdminTeamCard(team) {
        var title = $('admin-team-title');
        var actions = $('admin-team-actions');

        if (!team) {
            return;
        }

        if (title) {
            title.textContent = team.name;
        }

        renderAdminTeamPhoto(team);
        renderAdminTeamImages(team);

        if (!actions) {
            return;
        }

        if (state.editingTeamId === team.id) {
            actions.innerHTML =
                '<input type="text" id="team-rename-input" class="admin-input team-rename" maxlength="' +
                    CONFIG.maxTeamNameLength + '" value="' + esc(team.name) + '" aria-label="Новое название команды">' +
                '<button type="button" class="btn btn-primary" data-action="team-save" data-id="' + team.id + '">' +
                    icon('check') + 'Сохранить</button>' +
                '<button type="button" class="btn btn-ghost" data-action="team-cancel-edit" data-id="' + team.id + '">Отмена</button>';
            return;
        }

        actions.innerHTML =
            '<button type="button" class="btn btn-ghost" data-action="team-rename" data-id="' + team.id + '">' +
                icon('pencil') + 'Переименовать</button>' +
            '<button type="button" class="btn btn-danger" data-action="team-delete" data-id="' + team.id + '">' +
                icon('trash') + 'Удалить команду</button>';
    }

    /* --- Открытие команды и возврат к списку --- */

    function openTeam(teamId) {
        state.selectedTeamId = L.toInt(teamId);
        state.editingTeamId = null;
        state.editingPlayer = null;
        state.editingPlayerInfo = null;
        state.editingBan = null;

        // Карточка команды живёт в разделе «Команды»: открываем его,
        // даже если нажали на название команды из раздела «Матчи»
        showAdminTab('teams');

        renderAdminTeams();
        renderAdminPlayers();
        renderAdminPlayerBan();

        if (typeof window.scrollTo === 'function') {
            window.scrollTo(0, 0);
        }
    }

    function closeTeam() {
        state.selectedTeamId = null;
        state.editingTeamId = null;
        state.editingPlayer = null;
        state.editingPlayerInfo = null;
        state.editingBan = null;
        renderAdminTeams();
        renderAdminPlayers();
        renderAdminPlayerBan();
    }

    /**
     * Раздел «Матчи»: список матчей (сначала прошедшие, затем предстоящие)
     * либо карточка выбранного матча со счётом, голами и карточками.
     */
    function renderAdminMatches() {
        var listView = $('admin-match-list-view');
        var matchView = $('admin-match-view');
        var list = $('admin-matches-list');
        var match = findMatch(state.openMatchId);

        if (!match) {
            state.openMatchId = null;
            cancelMatchBanEdit();
        }

        if (listView) {
            listView.hidden = Boolean(match);
        }

        if (matchView) {
            matchView.hidden = !match;
        }

        if (match && list) {
            renderAdminMatchCard(match);
            return;
        }

        if (!list) {
            return;
        }

        // Показывается список матчей — форма ручного пропуска скрыта
        var banFormBox = $('admin-match-ban-form');

        if (banFormBox) {
            banFormBox.hidden = true;
            banFormBox.innerHTML = '';
        }

        var groups = L.groupMatchesForAdmin(state.data.matches);
        var searchInput = $('admin-match-search');
        var query = (searchInput ? searchInput.value : '').trim();

        if (query) {
            groups = {
                finished: L.searchMatches(groups.finished, state.data.teams, query),
                upcoming: L.searchMatches(groups.upcoming, state.data.teams, query)
            };
            groups.all = groups.finished.concat(groups.upcoming);
        }

        if (!groups.all.length) {
            list.innerHTML = '<p class="admin-hint py-4">' +
                (query
                    ? 'По запросу «' + esc(query) + '» матчей не найдено'
                    : 'Матчи ещё не добавлены — добавьте первый ниже.') +
            '</p>';
            return;
        }

        var parts = [];

        var appendGroup = function (title, matches) {
            if (!matches.length) {
                return;
            }

            parts.push('<p class="admin-hint uppercase tracking-wide mt-2 mb-1">' + esc(title) + '</p>');
            matches.forEach(function (item) {
                parts.push(matchListRow(item));
            });
        };

        appendGroup('Прошедшие', groups.finished);
        appendGroup('Предстоящие', groups.upcoming);

        list.innerHTML = parts.join('');
    }

    /** Строка матча в списке: дата, «Добрик 2 : 1 Оля», статус, голы и карточки. */
    function matchListRow(match) {
        var teamA = L.getTeamName(state.data.teams, match.teamA);
        var teamB = L.getTeamName(state.data.teams, match.teamB);
        var score = L.isFinished(match)
            ? '<span class="admin-row-score">' + match.scoreA + ' : ' + match.scoreB + '</span>'
            : '<span class="admin-row-score admin-muted">—</span>';

        return '<button type="button" class="admin-row" data-action="match-open" data-id="' + match.id + '">' +
            '<span class="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 min-w-0">' +
                '<span class="admin-hint whitespace-nowrap">' + esc(L.formatMatchWhen(match, 'numeric')) + '</span>' +
                '<span class="truncate font-medium">' + esc(teamA) + ' ' + score + ' ' + esc(teamB) + '</span>' +
            '</span>' +
            '<span class="admin-row-meta">' +
                statusPill(match) +
                matchSummary(match, 'admin-row-count') +
                icon('back', 'admin-row-arrow') +
            '</span>' +
        '</button>';
    }

    /** Название команды в карточке матча админки: нажатие открывает её карточку в разделе «Команды». */
    function adminTeamLink(teamId, name) {
        return '<button type="button" class="admin-score-team admin-score-link" data-action="team-open" data-id="' +
            L.toInt(teamId) + '" title="Открыть команду в разделе «Команды»">' + esc(name) + '</button>';
    }

    /** Карточка матча: счёт, состав обеих команд и отметки голов и карточек. */
    function renderAdminMatchCard(match) {
        var scoreBox = $('admin-match-score');
        var eventsBox = $('admin-match-events');
        var actionsBox = $('admin-match-actions');

        if (!scoreBox || !eventsBox || !actionsBox) {
            return;
        }

        var teamA = L.findTeam(state.data.teams, match.teamA);
        var teamB = L.findTeam(state.data.teams, match.teamB);
        var nameA = teamA ? teamA.name : 'Неизвестная команда';
        var nameB = teamB ? teamB.name : 'Неизвестная команда';
        // Кто пропускает этот матч из-за карточек (считается по событиям и правилам из настроек)
        var bans = L.matchSuspensions(state.data, match.id);
        var hint = L.isFinished(match)
            ? 'Записано голов: ' + L.countMatchGoals(match.events) + ' из ' + (match.scoreA + match.scoreB) +
                '. Зелёный мяч — гол, красный — автогол (мяч идёт в счёт соперника), прямоугольник — карточка; ' +
                'кнопка «Убрать» снимает последнюю запись игрока'
            : 'Счёт ещё не введён, но голы, автоголы и карточки можно отметить уже сейчас. ' +
                'Кнопка «Убрать» снимает последнюю запись игрока.';

        scoreBox.innerHTML =
            '<div class="flex flex-wrap items-center justify-between gap-2 mb-3">' +
                '<span class="admin-hint">' + esc(L.formatMatchWhen(match, 'long')) +
                    (match.referee ? ' · Судья: ' + esc(match.referee) : '') + '</span>' +
                statusPill(match) +
            '</div>' +
            '<div class="admin-score-line">' +
                adminTeamLink(match.teamA, nameA) +
                scoreInput(match, 'a', nameA) +
                '<span class="admin-muted">:</span>' +
                scoreInput(match, 'b', nameB) +
                adminTeamLink(match.teamB, nameB) +
            '</div>' +
            '<div class="flex flex-wrap items-center gap-3 mt-3">' +
                '<button type="button" class="btn btn-primary" data-action="match-save-score" data-id="' + match.id + '">' +
                    icon('check') + 'Сохранить счёт</button>' +
                '<span class="admin-hint">' + hint + '</span>' +
            '</div>';

        eventsBox.innerHTML = matchTeamColumn(match, teamA, match.teamA, nameA, bans) +
            matchTeamColumn(match, teamB, match.teamB, nameB, bans);

        renderAdminMatchBans(match, bans);

        // Кнопка «Назначить пропуск вручную»; после нажатия в этом блоке появляется форма
        var banFormBox = $('admin-match-ban-form');

        if (banFormBox) {
            banFormBox.hidden = false;

            if (state.matchBanMatchId === L.toInt(match.id)) {
                renderAdminMatchBanForm(match);
            } else {
                banFormBox.innerHTML =
                    '<button type="button" class="btn btn-ghost" data-action="match-ban-open" data-id="' + match.id + '">' +
                        icon('card-red') + 'Назначить пропуск вручную</button>';
            }
        }

        actionsBox.innerHTML =
            (L.isFinished(match)
                ? '<button type="button" class="btn btn-ghost" data-action="match-reopen" data-id="' + match.id + '">' +
                    icon('undo') + 'Переоткрыть матч</button>'
                : '') +
            '<button type="button" class="btn btn-ghost" data-action="match-edit" data-id="' + match.id + '">' +
                icon('pencil') + 'Изменить команды и дату</button>' +
            '<button type="button" class="btn btn-danger" data-action="match-delete" data-id="' + match.id + '">' +
                icon('trash') + 'Удалить матч</button>';
    }

    /** Поле счёта одной команды в карточке матча. */
    function scoreInput(match, side, teamName) {
        var value = side === 'a' ? match.scoreA : match.scoreB;

        return '<input type="number" min="0" max="' + CONFIG.maxScore + '" step="1" class="admin-score" id="score-' +
            side + '-' + match.id + '" value="' + (value === null ? '' : value) +
            '" aria-label="Счёт команды ' + esc(teamName) + '">';
    }

    /**
     * Блок дисквалификаций в карточке матча админки: кто пропускает этот матч
     * и по какой причине. Виден и для предстоящих, и для прошедших матчей.
     */
    function renderAdminMatchBans(match, bans) {
        var box = $('admin-match-bans');
        var entries = bans || [];

        if (!box) {
            return;
        }

        box.innerHTML =
            '<h3 class="admin-title">' + icon('card-red') +
                (L.isFinished(match) ? 'Пропустили матч' : 'Пропустят матч') + '</h3>' +
            (entries.length
                ? '<ul class="admin-ban-list">' + entries.map(function (entry) {
                    return '<li class="admin-ban-item">' +
                        '<span class="admin-ban-player">' + esc(entry.player) +
                            playerNumberBadge(entry.teamId, entry.player) + '</span>' +
                        '<span class="admin-ban-team">' + esc(entry.teamName) + '</span>' +
                        '<span class="admin-ban-reason">' + esc(banReasonText(entry)) + '</span>' +
                        (entry.reason === 'manual'
                            ? '<span class="admin-ban-reason">осталось после этого матча: ' + entry.manualRest + '</span>' +
                                '<button type="button" class="btn btn-sm btn-ghost" data-action="match-ban-clear" ' +
                                    'data-team="' + L.toInt(entry.teamId) + '" data-player="' + esc(entry.player) + '">' +
                                    'Снять</button>'
                            : '') +
                    '</li>';
                }).join('') + '</ul>'
                : '<p class="admin-hint">Дисквалификаций нет — играют все.</p>') +
            (L.isFinished(match) && entries.length
                ? '<p class="admin-hint mt-2">Матч сыгран: дисквалификации отбыты и на следующие матчи не переносятся.</p>'
                : '') +
            '<p class="admin-hint mt-2">' + esc(L.disciplineRuleText(state.data.settings)) +
                ' Правило меняется в разделе «Настройки» → «Дисциплина игроков».</p>';
    }

    /** Колонка одной команды в карточке матча: игроки, гол и две карточки. */
    function matchTeamColumn(match, team, teamId, teamName, bans) {
        var players = L.matchSquad(team, match.events, teamId);
        var suspended = (bans || []).filter(function (entry) {
            return L.toInt(entry.teamId) === L.toInt(teamId);
        });
        var rows = players.length
            ? players.map(function (player) {
                // Дисквалификацию ищем по имени: в списке игроков она отмечена значком
                var ban = suspended.filter(function (entry) {
                    return L.cleanText(entry.player).toLowerCase() === L.cleanText(player).toLowerCase();
                })[0];

                return matchPlayerRow(match, teamId, player, ban);
            }).join('')
            : '<p class="admin-hint py-1">Состав пуст — добавьте игроков в разделе «Команды».</p>';

        return '<div>' +
            '<p class="admin-hint uppercase tracking-wide mb-2">' + esc(teamName) + '</p>' +
            rows +
        '</div>';
    }

    /** Строка игрока: имя и четыре отметки — гол, автогол, жёлтая и красная карточки. */
    function matchPlayerRow(match, teamId, player, ban) {
        var goals = L.playerEventCount(match.events, teamId, player, 'goal');
        var ownGoals = L.playerEventCount(match.events, teamId, player, 'own-goal');
        var yellow = L.playerEventCount(match.events, teamId, player, 'yellow');
        var red = L.playerEventCount(match.events, teamId, player, 'red');
        var last = lastPlayerEvent(match.events, teamId, player);
        var undoLabel = last
            ? 'Убрать последнюю запись: ' + L.eventLabel(last.type)
            : 'Записей ещё нет — убирать нечего';

        return '<div class="event-row">' +
            '<span class="flex items-center gap-2 min-w-0">' +
                '<span class="truncate">' + esc(player) + '</span>' +
                playerNumberBadge(teamId, player) +
                // Игрок пропускает этот матч: отметки всё равно доступны — вдруг карточку
                // вписали по ошибке и её нужно снять
                (ban ? '<span class="event-ban" title="' + esc(banReasonText(ban)) + '">' +
                    icon('card-red') + 'пропуск</span>' : '') +
            '</span>' +
            '<span class="event-actions">' +
                eventButton(match.id, teamId, player, 'goal', goals) +
                eventButton(match.id, teamId, player, 'own-goal', ownGoals) +
                eventButton(match.id, teamId, player, 'yellow', yellow) +
                eventButton(match.id, teamId, player, 'red', red) +
                /* Кнопка видна всегда: пока записей нет — она приглушена,
                   после отметки снимает последнюю запись игрока */
                '<button type="button" class="event-btn event-btn-undo' + (last ? '' : ' is-empty') + '"' +
                    ' data-action="match-event-undo" data-id="' + match.id + '" data-team="' + teamId +
                    '" data-player="' + esc(player) + '"' +
                    ' title="' + esc(undoLabel) + '" aria-label="' + esc(undoLabel) + ': ' + esc(player) + '">' +
                    icon('undo') + '<span class="event-btn-text">Убрать</span>' +
                '</button>' +
            '</span>' +
        '</div>';
    }

    /** Последняя запись игрока в матче (нужна, чтобы показать, что именно уберётся). */
    function lastPlayerEvent(events, teamId, player) {
        var list = Array.isArray(events) ? events : [];
        var name = L.cleanText(player).toLowerCase();

        for (var i = list.length - 1; i >= 0; i--) {
            var event = list[i];

            if (L.toInt(event.team) === L.toInt(teamId) && L.cleanText(event.player).toLowerCase() === name) {
                return event;
            }
        }

        return null;
    }

    /**
     * Вид кнопок отметок. Имена классов перечислены явно: Tailwind собирает только
     * те классы, которые целиком встречаются в исходниках.
     * Гол и автогол — один и тот же мяч: у гола он зелёный, у автогола красный.
     */
    var EVENT_BUTTONS = {
        goal: { icon: 'ball', cls: 'event-btn-goal' },
        'own-goal': { icon: 'ball', cls: 'event-btn-owngoal' },
        yellow: { icon: 'card-yellow', cls: 'event-btn-yellow' },
        red: { icon: 'card-red', cls: 'event-btn-red' }
    };

    /** Кнопка отметки: неактивная — записи нет, активная — показывает количество. */
    function eventButton(matchId, teamId, player, type, count) {
        var label = L.eventLabel(type);
        var view = EVENT_BUTTONS[type] || EVENT_BUTTONS.goal;

        return '<button type="button" class="event-btn ' + view.cls + (count ? ' is-active' : '') + '"' +
            ' data-action="match-event" data-id="' + matchId + '" data-team="' + teamId +
            '" data-player="' + esc(player) + '" data-type="' + type + '"' +
            ' aria-pressed="' + (count ? 'true' : 'false') + '" title="' + esc(label) + '"' +
            ' aria-label="' + esc(label) + ': ' + esc(player) + '">' +
            icon(view.icon) +
            (count ? '<span class="event-count">' + count + '</span>' : '') +
        '</button>';
    }

    /* --- Открытие матча и возврат к списку --- */

    function openMatch(matchId) {
        state.openMatchId = L.toInt(matchId);
        renderAdminMatches();

        if (typeof window.scrollTo === 'function') {
            window.scrollTo(0, 0);
        }
    }

    function closeMatch() {
        state.openMatchId = null;
        renderAdminMatches();
    }

    /* --- Ручной пропуск матчей: назначение вручную, без карточек --- */

    /** Число из данных без исключений: некорректное значение превращается в 0. */
    function toIntSafe(value) {
        var number = L.toInt(value);

        return number === null ? 0 : number;
    }

    /**
     * Варианты «с какого матча начать»: предстоящие матчи команды.
     * Пустое значение — с ближайшего матча, поэтому подписано явно.
     */
    function banStartOptions(teamId, selected) {
        var upcoming = L.manualBanMatches(state.data, teamId, '', CONFIG.maxManualBanMatches);
        var current = L.toInt(selected);

        return '<option value="">С ближайшего матча</option>' + upcoming.map(function (match) {
            return '<option value="' + match.id + '"' + (current === match.id ? ' selected' : '') + '>' +
                esc(L.formatDate(match.date, 'numeric') + ' — ' + match.opponentName) + '</option>';
        }).join('');
    }

    /** Подсказка, какие матчи команды попадут под ручной пропуск. */
    function banMatchesPreview(teamId, fromId, count, createdAt) {
        var limit = L.toInt(count) || 0;

        if (!limit) {
            return '';
        }

        var list = L.manualBanMatches(state.data, teamId, fromId, limit, createdAt);

        if (!list.length) {
            return '<p class="admin-hint mt-2">У пропуска нет предстоящих матчей: он уже отбыт ' +
                'или матчи команды ещё не добавлены.</p>';
        }

        return '<p class="admin-hint mt-2">Пропустит: ' + list.map(function (match) {
            return esc(L.formatDate(match.date, 'numeric') + ' — ' + match.opponentName);
        }).join(', ') + '.</p>';
    }

    /**
     * Форма ручного пропуска в карточке команды: открывается кнопкой у игрока.
     * Поля — «с какого матча», «сколько матчей» и необязательная причина.
     */
    function renderAdminPlayerBan() {
        var box = $('admin-player-ban');

        if (!box) {
            return;
        }

        var team = L.findTeam(state.data.teams, state.editingBan ? state.editingBan.teamId : null);
        var index = state.editingBan ? state.editingBan.index : null;
        var player = (team && index !== null) ? team.players[index] : '';

        if (!team || !player) {
            state.editingBan = null;
            box.hidden = true;
            box.innerHTML = '';
            return;
        }

        var card = L.getManualSuspension(state.data, team.id, player);

        box.hidden = false;
        box.innerHTML =
            '<h3 class="admin-title">' + icon('card-red') + 'Пропуск матчей: ' + esc(player) +
                playerNumberBadge(team.id, player) + '</h3>' +
            '<p class="admin-hint mb-3">Команда «' + esc(team.name) + '». Пропуск действует на матчи команды ' +
                'подряд и не зависит от карточек: они складываются, матчи по карточкам из пропуска ' +
                'не вычитаются.</p>' +
            '<form data-form="player-ban" class="grid grid-cols-1 md:grid-cols-4 gap-3" novalidate>' +
                '<div>' +
                    '<label class="field-label text-dark-200" for="ban-start">С какого матча</label>' +
                    '<select id="ban-start" class="admin-input">' + banStartOptions(team.id, card.from) + '</select>' +
                '</div>' +
                '<div>' +
                    '<label class="field-label text-dark-200" for="ban-matches">Сколько матчей пропустить</label>' +
                    '<input type="number" id="ban-matches" class="admin-input" min="1" max="' +
                        CONFIG.maxManualBanMatches + '" step="1" inputmode="numeric" value="' +
                        (card.matches || 1) + '">' +
                '</div>' +
                '<div class="md:col-span-2">' +
                    '<label class="field-label text-dark-200" for="ban-reason">Причина (необязательно)</label>' +
                    '<input type="text" id="ban-reason" class="admin-input" maxlength="' +
                        CONFIG.maxManualBanReasonLength + '" placeholder="Например: решение лиги" value="' +
                        esc(card.reason) + '">' +
                '</div>' +
                '<div class="md:col-span-4 flex flex-wrap gap-2">' +
                    '<button type="submit" class="btn btn-primary">' + icon('check') + 'Сохранить пропуск</button>' +
                    '<button type="button" class="btn btn-ghost" data-action="player-ban-cancel">Отмена</button>' +
                    (card.matches
                        ? '<button type="button" class="btn btn-danger" data-action="player-ban-clear" data-team="' +
                            L.toInt(team.id) + '" data-index="' + index + '">' + icon('trash') +
                            'Снять пропуск</button>'
                        : '') +
                '</div>' +
                '<div class="md:col-span-4">' +
                    banMatchesPreview(team.id, card.from, card.matches, card.createdAt) + '</div>' +
                '<p id="player-ban-error" class="field-error md:col-span-4" role="alert"></p>' +
            '</form>';
    }

    /** Открывает форму ручного пропуска игрока. */
    function startPlayerBanEdit(teamId, index) {
        state.editingBan = { teamId: L.toInt(teamId), index: L.toInt(index) };
        renderAdminPlayerBan();

        var box = $('admin-player-ban');
        var input = $('ban-matches');

        if (box && typeof box.scrollIntoView === 'function') {
            box.scrollIntoView({ block: 'nearest' });
        }

        if (input && typeof input.focus === 'function') {
            input.focus();
        }
    }

    /** Закрывает форму ручного пропуска. */
    function cancelPlayerBanEdit() {
        state.editingBan = null;
        renderAdminPlayerBan();
    }

    /**
     * Форма «Назначить пропуск вручную» в карточке матча: команда, игрок, число матчей.
     * Первый матч пропуска — открытый матч: администратор сразу видит, на кого он влияет.
     */
    function renderAdminMatchBanForm(match) {
        var box = $('admin-match-ban-form');

        if (!box) {
            return;
        }

        var teams = state.data.teams;

        if (!match || !teams.length) {
            box.hidden = true;
            box.innerHTML = '';
            return;
        }

        var team = L.findTeam(teams, state.banTeamId) || teams[0];
        var players = Array.isArray(team.players) ? team.players : [];
        // У сыгранного матча пропуск начинается со следующего матча команды
        var first = L.isFinished(match)
            ? L.manualBanMatches(state.data, team.id, '', 1)[0]
            : L.manualBanMatches(state.data, team.id, match.id, 1)[0];

        box.hidden = false;
        box.innerHTML =
            '<h3 class="admin-title">' + icon('card-red') + 'Назначить пропуск вручную</h3>' +
            '<p class="admin-hint mb-3">' + (L.isFinished(match)
                ? 'Матч уже сыгран — пропуск начнётся со следующего матча команды игрока. '
                : 'Пропуск действует на матчи команды игрока подряд — этот и следующие. ') +
                (first
                    ? 'Первый матч команды «' + esc(team.name) + '»: <strong>' +
                        esc(L.formatDate(first.date, 'numeric') + ' — ' + first.opponentName) + '</strong>.'
                    : 'У команды «' + esc(team.name) + '» нет предстоящих матчей — пропуск начнётся ' +
                        'с первого добавленного.') +
                ' Матчи, пропущенные по карточкам, из назначенного числа не вычитаются.</p>' +
            '<form data-form="match-ban" class="grid grid-cols-1 md:grid-cols-4 gap-3" novalidate>' +
                '<div>' +
                    '<label class="field-label text-dark-200" for="ban-team">Команда</label>' +
                    '<select id="ban-team" class="admin-input">' + teams.map(function (item) {
                        return '<option value="' + item.id + '"' +
                            (toIntSafe(item.id) === toIntSafe(team.id) ? ' selected' : '') + '>' +
                            esc(item.name) + '</option>';
                    }).join('') + '</select>' +
                '</div>' +
                '<div>' +
                    '<label class="field-label text-dark-200" for="ban-player">Игрок</label>' +
                    '<select id="ban-player" class="admin-input"' + (players.length ? '' : ' disabled') + '>' +
                        (players.length
                            ? players.map(function (item) {
                                return '<option value="' + esc(item) + '">' + esc(item) + '</option>';
                            }).join('')
                            : '<option value="">Состав пуст</option>') +
                    '</select>' +
                '</div>' +
                '<div>' +
                    '<label class="field-label text-dark-200" for="ban-match-count">Сколько матчей пропустить</label>' +
                    '<input type="number" id="ban-match-count" class="admin-input" min="1" max="' +
                        CONFIG.maxManualBanMatches + '" step="1" inputmode="numeric" value="1">' +
                '</div>' +
                '<div>' +
                    '<label class="field-label text-dark-200" for="ban-match-reason">Причина (необязательно)</label>' +
                    '<input type="text" id="ban-match-reason" class="admin-input" maxlength="' +
                        CONFIG.maxManualBanReasonLength + '" placeholder="Например: решение лиги">' +
                '</div>' +
                '<div class="md:col-span-4 flex flex-wrap items-center gap-2">' +
                    '<button type="submit" class="btn btn-primary"' + (players.length ? '' : ' disabled') + '>' +
                        icon('check') + 'Назначить пропуск</button>' +
                    '<button type="button" class="btn btn-ghost" data-action="match-ban-cancel">Отмена</button>' +
                '</div>' +
                '<p id="match-ban-error" class="field-error md:col-span-4" role="alert"></p>' +
            '</form>';
    }

    /** Открывает форму ручного пропуска в карточке матча. */
    function startMatchBanEdit(matchId) {
        state.matchBanMatchId = L.toInt(matchId);
        state.banTeamId = null;
        renderAdminMatchBanForm(findMatch(state.matchBanMatchId));

        var select = $('ban-team');

        if (select && typeof select.focus === 'function') {
            select.focus();
        }
    }

    /** Закрывает форму ручного пропуска в карточке матча (на её месте снова кнопка). */
    function cancelMatchBanEdit() {
        state.matchBanMatchId = null;
        state.banTeamId = null;

        var box = $('admin-match-ban-form');
        var match = findMatch(state.openMatchId);

        if (!box) {
            return;
        }

        if (match) {
            renderAdminMatchCard(match);
            return;
        }

        box.hidden = true;
        box.innerHTML = '';
    }

    /** Сохраняет ручной пропуск из формы карточки команды. */
    function handlePlayerBanSubmit(event) {
        event.preventDefault();

        var team = L.findTeam(state.data.teams, state.editingBan ? state.editingBan.teamId : null);
        var index = state.editingBan ? state.editingBan.index : null;
        var player = (team && index !== null) ? team.players[index] : '';
        var matches = $('ban-matches');
        var reason = $('ban-reason');
        var start = $('ban-start');

        if (!team || !player) {
            setFieldError('player-ban-error', 'Игрок не найден — откройте команду заново');
            return;
        }

        var check = L.validateManualSuspension({
            teamId: team.id,
            player: player,
            matches: matches ? matches.value : '',
            reason: reason ? reason.value : '',
            from: start ? start.value : ''
        });

        if (!check.ok) {
            setFieldError('player-ban-error', check.error);
            return;
        }

        L.setManualSuspension(state.data, team.id, player, check.value);
        state.editingBan = null;
        setFieldError('player-ban-error', '');
        saveData('Пропуск матчей для игрока «' + player + '» сохранён');
    }

    /** Снимает ручной пропуск игрока из формы карточки команды. */
    function clearPlayerBan(teamId, index) {
        var team = L.findTeam(state.data.teams, teamId);
        var player = (team && index !== null) ? team.players[index] : '';

        if (!team || !player) {
            return;
        }

        if (!askConfirm('Снять ручной пропуск матчей у игрока «' + player + '»?')) {
            return;
        }

        L.removeManualSuspension(state.data, team.id, player);
        state.editingBan = null;
        saveData('Ручной пропуск игрока «' + player + '» снят');
    }

    /** Сохраняет пропуск, назначенный из карточки матча. */
    function handleMatchBanSubmit(event) {
        event.preventDefault();

        var match = findMatch(state.matchBanMatchId);
        var teamSelect = $('ban-team');
        var playerSelect = $('ban-player');
        var count = $('ban-match-count');
        var reason = $('ban-match-reason');

        if (!match) {
            setFieldError('match-ban-error', 'Матч не найден — откройте его заново');
            return;
        }

        // Для сыгранного матча пропуск начинается со следующего матча команды
        var teamId = toIntSafe(teamSelect ? teamSelect.value : '');
        var nextMatch = L.manualBanMatches(state.data, teamId, '', 1)[0];
        var check = L.validateManualSuspension({
            teamId: teamSelect ? teamSelect.value : '',
            player: playerSelect ? playerSelect.value : '',
            matches: count ? count.value : '',
            reason: reason ? reason.value : '',
            from: L.isFinished(match) && nextMatch ? nextMatch.id : match.id
        });

        if (!check.ok) {
            setFieldError('match-ban-error', check.error);
            return;
        }

        L.setManualSuspension(state.data, check.value.teamId, check.value.player, check.value);
        state.matchBanMatchId = null;
        state.banTeamId = null;
        setFieldError('match-ban-error', '');
        saveData('Пропуск матчей для игрока «' + check.value.player + '» назначен');
    }

    /** Снимает ручной пропуск игрока кнопкой в карточке матча. */
    function clearMatchBan(teamId, player) {
        var team = L.findTeam(state.data.teams, teamId);
        var name = L.cleanText(player, CONFIG.maxPlayerNameLength);
        var firstName = null;

        (team && Array.isArray(team.players) ? team.players : []).forEach(function (item) {
            if (!firstName && L.cleanText(item).toLowerCase() === name.toLowerCase()) {
                firstName = item;
            }
        });

        if (!team || !firstName || !L.hasManualSuspension(state.data, team.id, firstName)) {
            return;
        }

        if (!askConfirm('Снять ручной пропуск матчей у игрока «' + firstName + '»?')) {
            return;
        }

        L.removeManualSuspension(state.data, team.id, firstName);
        saveData('Ручной пропуск игрока «' + firstName + '» снят');
    }

    /** Состав выбранной команды: игроки, переименование и удаление. */
    function renderAdminPlayers() {
        var container = $('admin-players-list');

        if (!container) {
            return;
        }

        var team = L.findTeam(state.data.teams, state.selectedTeamId);

        if (!team) {
            container.innerHTML = '<p class="admin-hint py-2">Откройте команду в списке выше, чтобы работать с составом.</p>';
            return;
        }

        if (!team.players.length) {
            container.innerHTML = '<p class="admin-hint py-2">В команде «' + esc(team.name) + '» пока нет игроков</p>';
            return;
        }

        // Действующие ручные пропуски: отбытые записи остаются в данных,
        // но значком в составе больше не показываются
        var activeManual = {};
        var suspensions = L.computeSuspensions(state.data).bans;

        Object.keys(suspensions).forEach(function (matchId) {
            suspensions[matchId].forEach(function (entry) {
                if (entry.reason === 'manual') {
                    activeManual[entry.teamId + '|' + L.cleanText(entry.player).toLowerCase()] = true;
                }
            });
        });

        container.innerHTML = team.players.map(function (player, index) {
            var isEditing = !!state.editingPlayer &&
                state.editingPlayer.teamId === team.id &&
                state.editingPlayer.index === index;
            var hasPhoto = hasPlayerPhoto(team.id, player);
            var hasInfo = L.hasPlayerInfo(state.data, team.id, player);
            var manualBan = L.getManualSuspension(state.data, team.id, player);
            var manualActive = !!manualBan.matches &&
                !!activeManual[team.id + '|' + L.cleanText(player).toLowerCase()];
            var isBusy = !!state.photoBusy && state.photoBusy.kind === 'player' &&
                state.photoBusy.teamId === L.toInt(team.id) && state.photoBusy.index === index;

            if (isEditing) {
                return '<div class="admin-card flex items-center gap-2">' +
                    '<input type="text" id="player-rename-input" class="admin-input" maxlength="' + CONFIG.maxPlayerNameLength +
                        '" value="' + esc(player) + '" aria-label="Новое имя игрока">' +
                    '<button type="button" class="btn btn-sm btn-primary" data-action="player-save" data-team="' + team.id +
                        '" data-index="' + index + '" title="Сохранить">' + icon('check') + '</button>' +
                    '<button type="button" class="btn btn-sm btn-ghost" data-action="player-cancel-edit" title="Отмена">Отмена</button>' +
                '</div>';
            }

            return '<div class="admin-card flex items-center justify-between gap-2">' +
                '<span class="flex items-center gap-2 min-w-0">' +
                    playerAvatar(team.id, player, { small: true }) +
                    '<span class="truncate"><span class="admin-muted mr-2">' + (index + 1) + '.</span>' + esc(player) + '</span>' +
                    playerNumberBadge(team.id, player) +
                    (manualActive
                        ? '<span class="admin-ban-badge">' + icon('card-red') + manualBan.matches + ' ' +
                            esc(L.pluralWord(manualBan.matches, 'матч', 'матча', 'матчей')) + '</span>'
                        : '') +
                '</span>' +
                '<span class="flex items-center gap-1 flex-none">' +
                    (isBusy
                        ? '<span class="admin-hint whitespace-nowrap">Загружаю…</span>'
                        : photoInput(team.id, index, player, hasPhoto)) +
                    (hasPhoto && !isBusy
                        ? '<button type="button" class="btn btn-sm btn-ghost" data-action="player-photo-remove" data-team="' +
                            team.id + '" data-index="' + index + '" title="Убрать фото игрока">' + icon('photo-off') + '</button>'
                        : '') +
                    '<button type="button" class="btn btn-sm btn-ghost" data-action="player-info-open" data-team="' + team.id +
                        '" data-index="' + index + '" title="' + esc(hasInfo
                            ? 'Игровой номер и принадлежность заполнены — изменить'
                            : 'Заполнить игровой номер и принадлежность') + '">' + icon('info') + '</button>' +
                    '<button type="button" class="btn btn-sm btn-ghost" data-action="player-ban-open" data-team="' + team.id +
                        '" data-index="' + index + '" title="' + esc(manualActive
                            ? 'Пропуск действует — изменить число матчей'
                            : (manualBan.matches
                                ? 'Пропуск отбыт — изменить или снять'
                                : 'Назначить пропуск матчей')) + '">' + icon('card-red') + '</button>' +
                    '<button type="button" class="btn btn-sm btn-ghost" data-action="player-rename" data-team="' + team.id +
                        '" data-index="' + index + '" title="Переименовать">' + icon('pencil') + '</button>' +
                    '<button type="button" class="btn btn-sm btn-danger" data-action="player-delete" data-team="' + team.id +
                        '" data-index="' + index + '" title="Удалить">' + icon('trash') + '</button>' +
                '</span>' +
            '</div>';
        }).join('');
    }

    /* --- Данные игрока: игровой номер и принадлежность (форма администратора) --- */

    /** Открывает форму данных игрока. */
    function startPlayerInfoEdit(teamId, index) {
        state.editingPlayerInfo = { teamId: L.toInt(teamId), index: L.toInt(index) };
        renderAdminPlayerInfo();

        var box = $('admin-player-info');
        var input = $('player-number');

        if (box && typeof box.scrollIntoView === 'function') {
            box.scrollIntoView({ block: 'nearest' });
        }

        if (input && typeof input.focus === 'function') {
            input.focus();
        }
    }

    function cancelPlayerInfoEdit() {
        state.editingPlayerInfo = null;
        renderAdminPlayerInfo();
    }

    /** Убирает игровой номер и принадлежность игрока. */
    function clearPlayerInfo(teamId, index) {
        var team = L.findTeam(state.data.teams, teamId);
        var player = (team && index !== null) ? team.players[index] : '';

        if (!team || !player) {
            return;
        }

        if (!askConfirm('Убрать игровой номер и принадлежность игрока «' + player + '»?')) {
            return;
        }

        L.removePlayerInfo(state.data, team.id, player);
        state.editingPlayerInfo = null;
        saveData('Данные игрока убраны');
    }

    /** Сохраняет игровой номер и принадлежность из формы. */
    function handlePlayerInfoSubmit(event) {
        event.preventDefault();

        var team = L.findTeam(state.data.teams, state.editingPlayerInfo ? state.editingPlayerInfo.teamId : null);
        var index = state.editingPlayerInfo ? state.editingPlayerInfo.index : null;
        var player = (team && index !== null) ? team.players[index] : '';
        var number = $('player-number');
        var note = $('player-note');

        if (!team || !player) {
            setFieldError('player-info-error', 'Игрок не найден — откройте команду заново');
            return;
        }

        var check = L.validatePlayerInfo({
            number: number ? number.value : '',
            note: note ? note.value : ''
        });

        if (!check.ok) {
            setFieldError('player-info-error', check.error);
            return;
        }

        L.setPlayerInfo(state.data, team.id, player, check.value);
        state.editingPlayerInfo = null;
        setFieldError('player-info-error', '');
        saveData('Данные игрока «' + player + '» сохранены');
    }

    /**
     * Форма данных игрока: игровой номер и принадлежность.
     * Открывается кнопкой у игрока в карточке команды; пока игрок не выбран — скрыта.
     */
    function renderAdminPlayerInfo() {
        var box = $('admin-player-info');

        if (!box) {
            return;
        }

        var team = L.findTeam(state.data.teams, state.editingPlayerInfo ? state.editingPlayerInfo.teamId : null);
        var index = state.editingPlayerInfo ? state.editingPlayerInfo.index : null;
        var player = (team && index !== null) ? team.players[index] : '';

        if (!team || !player) {
            state.editingPlayerInfo = null;
            box.hidden = true;
            box.innerHTML = '';
            return;
        }

        var info = L.getPlayerInfo(state.data, team.id, player);

        box.hidden = false;
        box.innerHTML =
            '<h3 class="admin-title">' + icon('info') + 'Данные игрока: ' + esc(player) +
                playerNumberBadge(team.id, player) + '</h3>' +
            '<p class="admin-hint mb-3">Команда «' + esc(team.name) + '». Игровой номер виден рядом с именем ' +
                'во всех списках, а вместе с принадлежностью — на карточке игрока ' +
                '(она открывается нажатием на имя игрока в составе).</p>' +
            '<form data-form="player-info" class="grid grid-cols-1 md:grid-cols-4 gap-3" novalidate>' +
                '<div>' +
                    '<label class="field-label text-dark-200" for="player-number">Игровой номер</label>' +
                    '<input type="number" id="player-number" class="admin-input" min="0" max="' +
                        CONFIG.maxPlayerNumber + '" step="1" inputmode="numeric" placeholder="Например, 10" value="' +
                        esc(info.number) + '">' +
                '</div>' +
                '<div class="md:col-span-3">' +
                    '<label class="field-label text-dark-200" for="player-note">Принадлежность</label>' +
                    '<textarea id="player-note" class="admin-input" rows="3" maxlength="' +
                        CONFIG.maxPlayerNoteLength + '" placeholder="Например: школа №5, тренер Петров. ' +
                        'Играл за «Динамо» до 2023 года.">' + esc(info.note) + '</textarea>' +
                    '<p class="admin-hint">Заполнено <span id="player-note-count">' + String(info.note.length) +
                        '</span> из ' + CONFIG.maxPlayerNoteLength +
                        ' символов — примерно 3–4 коротких предложения.</p>' +
                '</div>' +
                '<div class="md:col-span-4 flex flex-wrap gap-2">' +
                    '<button type="submit" class="btn btn-primary">' + icon('check') + 'Сохранить данные</button>' +
                    '<button type="button" class="btn btn-ghost" data-action="player-info-cancel">Отмена</button>' +
                    (L.hasPlayerInfo(state.data, team.id, player)
                        ? '<button type="button" class="btn btn-danger" data-action="player-info-clear" data-team="' +
                            L.toInt(team.id) + '" data-index="' + index + '">' + icon('trash') +
                            'Убрать данные</button>'
                        : '') +
                '</div>' +
                '<p id="player-info-error" class="field-error md:col-span-4" role="alert"></p>' +
            '</form>';
    }

    /**
     * Заполняет выпадающие списки команд в форме матча.
     * Текущий выбор сохраняется, если команда ещё существует
     * (раньше список пересоздавался и выделение сбрасывалось).
     */
    function fillAdminSelects() {
        var options = state.data.teams.map(function (team) {
            return '<option value="' + team.id + '">' + esc(team.name) + '</option>';
        }).join('');

        ['match-team-a', 'match-team-b'].forEach(function (selectId) {
            var select = $(selectId);

            if (!select) {
                return;
            }

            var previous = select.value;

            select.innerHTML = options || '<option value="">Нет команд</option>';
            select.disabled = !state.data.teams.length;

            if (previous && L.findTeam(state.data.teams, previous)) {
                select.value = previous;
            }
        });
    }

    /* ================================================================== */
    /* Роутинг и сессия администратора (хэш-адреса: #/standings и т.п.)   */
    /* ================================================================== */

    var ROUTES = {
        home: true, standings: true, teams: true, matches: true, players: true,
        allplayers: true, admin: true, player: true
    };

    /**
     * Какой пункт меню подсвечивать на странице. Карточка игрока — часть раздела
     * «Команды»: в меню нет своего пункта, поэтому подсвечиваем команды.
     */
    var NAV_FOR_ROUTE = { player: 'teams' };

    /**
     * Разбор хэша. Обычные адреса («#/matches») открывают страницу, «#/match/5» —
     * страницу матчей с детальным результатом матча №5, «#/team/3» — страницу
     * команды №3, «#/player/3/1» — карточку игрока №1 из заявки команды №3.
     */
    function parseHash() {
        var raw = String(window.location.hash || '')
            .replace(/^#\/?/, '')
            .replace(/\/+$/, '')
            .toLowerCase();
        var parts = raw.split('/');

        if (parts[0] === 'match') {
            return { route: 'matches', matchId: L.toInt(parts[1]), teamId: null, playerTeamId: null, playerIndex: null };
        }

        if (parts[0] === 'team') {
            return { route: 'teams', matchId: null, teamId: L.toInt(parts[1]), playerTeamId: null, playerIndex: null };
        }

        if (parts[0] === 'player') {
            return {
                route: 'player',
                matchId: null,
                teamId: null,
                playerTeamId: L.toInt(parts[1]),
                playerIndex: L.toInt(parts[2])
            };
        }

        return {
            route: ROUTES[raw] ? raw : 'home',
            matchId: null,
            teamId: null,
            playerTeamId: null,
            playerIndex: null
        };
    }

    function askConfirm(question) {
        if (typeof window.confirm !== 'function') {
            return true;
        }

        return window.confirm(question);
    }

    function findMatch(matchId) {
        var id = L.toInt(matchId);

        for (var i = 0; i < state.data.matches.length; i++) {
            if (L.toInt(state.data.matches[i].id) === id) {
                return state.data.matches[i];
            }
        }

        return null;
    }

    function readAdminSession() {
        var storage = getStorage('session');

        try {
            return !!storage && storage.getItem(CONFIG.sessionKey) === '1';
        } catch (error) {
            return false;
        }
    }

    function writeAdminSession(isAdmin) {
        var storage = getStorage('session');

        try {
            if (!storage) {
                return;
            }

            if (isAdmin) {
                storage.setItem(CONFIG.sessionKey, '1');
            } else {
                storage.removeItem(CONFIG.sessionKey);
            }
        } catch (error) {
            // приватный режим браузера — просто игнорируем
        }
    }

    function sectionForRoute(route) {
        if (route === 'admin') {
            return state.admin ? 'page-admin-dashboard' : 'page-admin-login';
        }

        return 'page-' + route;
    }

    /* --- Кнопка «Назад»: возвращает на предыдущую страницу --- */

    /** Сколько страниц помним, чтобы стек не рос бесконечно. */
    var HISTORY_LIMIT = 20;

    /** Названия страниц для кнопки «Назад». */
    var PAGE_TITLES = {
        home: 'Главная',
        standings: 'Таблица',
        teams: 'Команды',
        matches: 'Матчи',
        players: 'Лучшие бомбардиры',
        allplayers: 'Все игроки',
        player: 'Игрок',
        admin: 'Админ-панель'
    };

    /** Текущая страница как запись истории: маршрут и открытая детальная страница. */
    function currentPage() {
        return {
            route: state.route,
            matchId: state.publicMatchId,
            teamId: state.publicTeamId,
            playerTeamId: state.publicPlayerTeamId,
            playerIndex: state.publicPlayerIndex
        };
    }

    /** Это одна и та же страница? */
    function samePage(a, b) {
        return a.route === b.route &&
            L.toInt(a.matchId) === L.toInt(b.matchId) &&
            L.toInt(a.teamId) === L.toInt(b.teamId) &&
            L.toInt(a.playerTeamId) === L.toInt(b.playerTeamId) &&
            L.toInt(a.playerIndex) === L.toInt(b.playerIndex);
    }

    /** Название страницы для подписи у кнопки «Назад». */
    function pageTitle(page) {
        return PAGE_TITLES[page.route] || PAGE_TITLES.home;
    }

    /** Хэш-адрес страницы (с учётом открытого матча, команды или игрока). */
    function hashForPage(page) {
        if (page.route === 'matches' && page.matchId) {
            return matchHash(page.matchId);
        }

        if (page.route === 'teams' && page.teamId) {
            return teamHash(page.teamId);
        }

        if (page.route === 'player' && page.playerTeamId) {
            return playerHash(page.playerTeamId, page.playerIndex === null ? 0 : page.playerIndex);
        }

        return '#/' + page.route;
    }

    /** Показывает кнопку «Назад» в шапке, если есть куда возвращаться. */
    function renderBackButton() {
        var button = $('back-button');

        if (!button) {
            return;
        }

        var previous = state.history.length ? state.history[state.history.length - 1] : null;

        button.hidden = !previous;

        var title = previous
            ? 'Вернуться на страницу «' + pageTitle(previous) + '»'
            : 'Возвращаться пока некуда';

        button.setAttribute('title', title);
        button.setAttribute('aria-label', title);
    }

    /** Запоминает страницу, с которой уходим (детальные страницы внутри раздела не считаются). */
    function rememberPage(page, target) {
        if (page.route === target.route || !page.route) {
            return;
        }

        state.history.push(page);

        if (state.history.length > HISTORY_LIMIT) {
            state.history.shift();
        }
    }

    /** Возвращает на предыдущую страницу. */
    function goBack() {
        var previous = state.history.pop();

        if (!previous) {
            return;
        }

        applyRoute(previous.route, {
            back: true,
            scroll: false,
            matchId: previous.matchId === undefined ? null : previous.matchId,
            teamId: previous.teamId === undefined ? null : previous.teamId,
            playerTeamId: previous.playerTeamId === undefined ? null : previous.playerTeamId,
            playerIndex: previous.playerIndex === undefined ? null : previous.playerIndex,
            hash: hashForPage(previous)
        });

        if (typeof window.scrollTo === 'function') {
            window.scrollTo(0, 0);
        }
    }

    /**
     * Плитка-счётчик открытого сейчас раздела получает класс active.
     * «Матчей» и «Завершено» ведут на одну страницу, поэтому их различает фильтр матчей.
     */
    function syncStatTiles() {
        qsa('[data-stat]').forEach(function (tile) {
            var stat = tile.getAttribute('data-stat');
            var isActive;

            if (stat === 'matches' || stat === 'finished') {
                isActive = state.route === 'matches' &&
                    (state.matchesFilter === 'finished') === (stat === 'finished');
            } else {
                isActive = state.route === stat;
            }

            tile.classList.toggle('active', isActive);

            if (isActive) {
                tile.setAttribute('aria-current', 'true');
            } else {
                tile.removeAttribute('aria-current');
            }
        });
    }

    /**
     * Появление контента при переходе в раздел: карточки списков мягко въезжают снизу
     * друг за другом, миниатюры фотографий проявляются. Классы живут только во время
     * перехода и потом снимаются, поэтому фоновое обновление данных ничего не «переигрывает».
     */
    var STAGGER_CONTAINERS = ['next-match', 'upcoming-matches', 'matches-list', 'teams-grid'];

    function playStagger() {
        var section = document.querySelector('.page-section.active');

        if (!canAnimate(section)) {
            return;
        }

        STAGGER_CONTAINERS.forEach(function (id) {
            var box = $(id);

            if (box && box.offsetParent !== null) {
                box.classList.remove('ft-stagger');
                void box.offsetWidth; // перезапуск анимации, даже если класс стоял только что
                box.classList.add('ft-stagger');
            }
        });

        section.classList.add('ft-rise');

        if (state.staggerTimer) {
            window.clearTimeout(state.staggerTimer);
        }

        state.staggerTimer = window.setTimeout(function () {
            STAGGER_CONTAINERS.forEach(function (id) {
                var box = $(id);

                if (box) {
                    box.classList.remove('ft-stagger');
                }
            });

            section.classList.remove('ft-rise');
            state.staggerTimer = null;
        }, 900);
    }

    /** Переключение страницы: активная секция, подсветка меню (в т.ч. мобильного), хэш. */
    function applyRoute(route, options) {
        var opts = options || {};
        var target = ROUTES[route] ? route : 'home';
        var sectionId = sectionForRoute(target);
        var previous = currentPage();

        // Переход на другую страницу закрывает полноэкранный просмотр фотографии
        if (state.imageViewer) {
            closeTeamImageViewer();
        }

        /* Какая страница открыта: список или детальная страница (матч, команда, игрок).
           opts.matchId / opts.teamId / opts.playerTeamId === null — показать список,
           число — открыть детальную страницу, undefined — оставить как есть
           (внутренняя перерисовка). */
        if (target === 'matches' && opts.matchId !== undefined) {
            state.publicMatchId = L.toInt(opts.matchId);
        } else if (target !== 'matches') {
            state.publicMatchId = null;
        }

        if (target === 'teams' && opts.teamId !== undefined) {
            state.publicTeamId = L.toInt(opts.teamId);
        } else if (target !== 'teams') {
            state.publicTeamId = null;
        }

        if (target === 'player' && opts.playerTeamId !== undefined) {
            state.publicPlayerTeamId = L.toInt(opts.playerTeamId);
            state.publicPlayerIndex = L.toInt(opts.playerIndex);
        } else if (target !== 'player') {
            state.publicPlayerTeamId = null;
            state.publicPlayerIndex = null;
        }

        /* Кнопка «Назад»: запоминаем страницу, с которой уходим. Переходы внутри
           раздела (список ⇄ матч, список ⇄ команда) новой страницей не считаются,
           возврат по кнопке и стартовый переход тоже не записываются. */
        if (!opts.back && !opts.replace) {
            rememberPage(previous, { route: target });
        }

        state.route = target;

        qsa('.page-section').forEach(function (section) {
            section.classList.toggle('active', section.id === sectionId);
        });

        // Страницы без своего пункта меню (карточка игрока) подсвечивают раздел, к которому относятся
        var navTarget = NAV_FOR_ROUTE[target] || target;

        qsa('[data-nav]').forEach(function (element) {
            var isActive = element.getAttribute('data-nav') === navTarget;

            element.classList.toggle('active', isActive);

            if (isActive) {
                element.setAttribute('aria-current', 'page');
            } else {
                element.removeAttribute('aria-current');
            }
        });

        /* Табло с названием турнира и плитки-счётчики показываем только на главной:
           на остальных страницах контент начинается сразу сверху — без прокрутки.
           В админке блок тоже скрыт (там своя рабочая область). */
        var siteHead = $('site-head');

        if (siteHead) {
            siteHead.hidden = target !== 'home';
        }

        syncStatTiles();

        var menu = $('mobile-menu');

        if (menu) {
            menu.classList.add('hidden');
        }

        if (opts.updateHash !== false) {
            var hash = opts.hash || ('#/' + target);

            if (window.location.hash !== hash) {
                window.location.hash = hash;
            }
        }

        if (opts.scroll !== false && typeof window.scrollTo === 'function') {
            window.scrollTo(0, 0);
        }

        if (target === 'admin') {
            prepareAdminPage();
        } else if (target === 'home') {
            renderHome();
        } else if (target === 'standings') {
            renderStandings();
        } else if (target === 'teams') {
            renderTeams();
        } else if (target === 'matches') {
            renderMatches();
        } else if (target === 'players') {
            renderPlayers();
        } else if (target === 'allplayers') {
            renderAllPlayers();
        } else if (target === 'player') {
            renderPlayerCard();
        }

        renderBackButton();
        playStagger();

        /* Блик по табло и отклик нот — только на главной: там сам табло и есть.
           Уходим на другую страницу — снимаем отклик, ноты остаются чистыми.
           Заодно запускаем и останавливаем отсчёт до ближайшего матча. */
        if (target === 'home') {
            startNoteSheen();
            startCountdowns();
        } else {
            stopNoteSheen();
            stopCountdowns();
        }
    }

    function prepareAdminPage() {
        if (!state.admin) {
            var password = $('admin-password');

            if (password) {
                password.value = '';
            }

            setFieldError('login-error', '');
            return;
        }

        renderAdmin();
        resetMatchForm();
        resetPlayerForm();
        renderAdminSettings();
    }

    function handleAdminLogin(event) {
        event.preventDefault();

        var input = $('admin-password');

        if (!L.adminPasswordMatches(input ? input.value : '')) {
            setFieldError('login-error', 'Неверный пароль');
            toast('Неверный пароль', 'error');
            return;
        }

        state.admin = true;
        writeAdminSession(true);
        setFieldError('login-error', '');

        if (input) {
            input.value = '';
        }

        applyRoute('admin');
        toast('Вы вошли в режим администратора', 'success');
    }

    function handleLogout() {
        state.admin = false;
        state.settingsOpen = false;
        state.editingTeamId = null;
        state.editingMatchId = null;
        state.editingPlayer = null;
        state.editingBan = null;
        state.matchBanMatchId = null;
        state.banTeamId = null;
        state.selectedTeamId = null;
        state.openMatchId = null;
        // Следующий вход начинается с раздела «Команды»
        state.adminTab = DEFAULT_ADMIN_TAB;
        writeAdminSession(false);
        applyRoute('home');
        toast('Вы вышли из админ-панели', 'info');
    }

    /* ================================================================== */
    /* Формы админки: подготовка и сброс                                  */
    /* ================================================================== */

    function resetMatchForm() {
        state.editingMatchId = null;

        var title = $('match-form-title');
        var submit = $('match-submit');
        var cancel = $('match-cancel');
        var date = $('match-date');

        if (title) {
            title.textContent = 'Добавить матч';
        }

        if (submit) {
            submit.innerHTML = icon('plus') + 'Сохранить матч';
        }

        if (cancel) {
            cancel.hidden = true;
        }

        ['match-score-a', 'match-score-b', 'match-time', 'match-referee'].forEach(function (id) {
            var input = $(id);

            if (input) {
                input.value = '';
            }
        });

        if (date) {
            date.value = L.todayISO();
        }

        setFieldError('match-form-error', '');
    }

    function resetPlayerForm() {
        state.editingPlayer = null;

        var input = $('new-player-name');

        if (input) {
            input.value = '';
        }

        setFieldError('player-form-error', '');
    }

    function readMatchForm() {
        var read = function (id) {
            var element = $(id);
            return element ? element.value : '';
        };

        return {
            teamA: read('match-team-a'),
            teamB: read('match-team-b'),
            scoreA: read('match-score-a'),
            scoreB: read('match-score-b'),
            date: read('match-date'),
            time: read('match-time'),
            referee: read('match-referee')
        };
    }

    /** Загружает матч в форму (режим редактирования). */
    function startMatchEdit(matchId) {
        var match = findMatch(matchId);

        if (!match) {
            toast('Матч не найден', 'error');
            return;
        }

        state.editingMatchId = match.id;

        var setValue = function (id, value) {
            var element = $(id);

            if (element) {
                element.value = value;
            }
        };

        setValue('match-team-a', String(match.teamA));
        setValue('match-team-b', String(match.teamB));
        setValue('match-date', match.date || L.todayISO());
        setValue('match-time', L.normalizeMatchTime(match.time));
        setValue('match-referee', match.referee || '');
        setValue('match-score-a', match.scoreA === null ? '' : String(match.scoreA));
        setValue('match-score-b', match.scoreB === null ? '' : String(match.scoreB));

        var title = $('match-form-title');
        var submit = $('match-submit');
        var cancel = $('match-cancel');

        if (title) {
            title.textContent = 'Изменить матч';
        }

        if (submit) {
            submit.innerHTML = icon('check') + 'Сохранить изменения';
        }

        if (cancel) {
            cancel.hidden = false;
        }

        setFieldError('match-form-error', '');

        // Форма живёт в списке матчей: закрываем карточку, чтобы она была видна
        state.openMatchId = null;
        renderAdminMatches();

        if (typeof window.scrollTo === 'function') {
            window.scrollTo(0, 0);
        }
    }

    /* ================================================================== */
    /* Команды: добавление, переименование, удаление                      */
    /* ================================================================== */

    function handleAddTeam(event) {
        event.preventDefault();

        var input = $('new-team-name');
        var check = L.validateTeamName(input ? input.value : '', state.data.teams);

        if (!check.ok) {
            setFieldError('team-form-error', check.error);
            return;
        }

        state.data.teams.push({
            id: L.nextFreeId(state.data.teams),
            name: check.value,
            players: []
        });

        if (input) {
            input.value = '';
        }

        setFieldError('team-form-error', '');
        saveData('Команда «' + check.value + '» добавлена');
    }

    function startTeamRename(teamId) {
        state.editingTeamId = L.toInt(teamId);
        renderAdminTeams();

        var input = $('team-rename-input');

        if (input) {
            input.focus();
        }
    }

    function cancelTeamRename() {
        state.editingTeamId = null;
        renderAdminTeams();
    }

    function saveTeamRename(teamId) {
        var team = L.findTeam(state.data.teams, teamId);
        var input = $('team-rename-input');

        if (!team || !input) {
            return;
        }

        var check = L.validateTeamName(input.value, state.data.teams, { ignoreId: team.id });

        if (!check.ok) {
            toast(check.error, 'error');
            input.focus();
            return;
        }

        team.name = check.value;
        state.editingTeamId = null;
        saveData('Команда переименована');
    }

    function deleteTeam(teamId) {
        var team = L.findTeam(state.data.teams, teamId);

        if (!team) {
            return;
        }

        var related = state.data.matches.filter(function (match) {
            return match.teamA === team.id || match.teamB === team.id;
        }).length;

        var question = 'Удалить команду «' + team.name + '»?' +
            (related ? '\nВместе с ней будут удалены матчи: ' + related + '.' : '');

        if (!askConfirm(question)) {
            return;
        }

        state.data.teams = state.data.teams.filter(function (item) {
            return item.id !== team.id;
        });

        state.data.matches = state.data.matches.filter(function (match) {
            return match.teamA !== team.id && match.teamB !== team.id;
        });

        if (state.editingPlayer && state.editingPlayer.teamId === team.id) {
            state.editingPlayer = null;
        }

        if (state.editingPlayerInfo && state.editingPlayerInfo.teamId === team.id) {
            state.editingPlayerInfo = null;
        }

        if (state.editingTeamId === team.id) {
            state.editingTeamId = null;
        }

        if (state.selectedTeamId === team.id) {
            state.selectedTeamId = null;
        }

        var removedImages = L.getTeamImages(state.data, team.id);

        removedImages.forEach(function (path) {
            delete state.photoPreviews[path];
        });

        // Фото игроков и эмблема удалённой команды больше не нужны (файлы остаются в истории)
        L.removeTeamPhotos(state.data, team.id);
        L.removeTeamPhoto(state.data, team.id);
        L.removeTeamImages(state.data, team.id);

        if (state.imageViewer && state.imageViewer.teamId === team.id) {
            state.imageViewer = null;
        }

        // Игровой номер и принадлежность игроков удалённой команды — тоже
        L.removeTeamPlayerInfo(state.data, team.id);

        // Ручные пропуски игроков удалённой команды тоже убираем
        L.removeTeamManualSuspensions(state.data, team.id);

        saveData('Команда «' + team.name + '» удалена');
    }

    /* ================================================================== */
    /* Матчи: добавление, правка, счёт, переоткрытие, удаление            */
    /* ================================================================== */

    function handleMatchSubmit(event) {
        event.preventDefault();

        var check = L.validateMatchInput(readMatchForm(), state.data.teams);

        if (!check.ok) {
            setFieldError('match-form-error', check.error);
            return;
        }

        setFieldError('match-form-error', '');

        if (state.editingMatchId !== null) {
            var match = findMatch(state.editingMatchId);

            if (!match) {
                toast('Матч не найден', 'error');
                resetMatchForm();
                return;
            }

            match.teamA = check.match.teamA;
            match.teamB = check.match.teamB;
            match.date = check.match.date;
            match.time = check.match.time;
            match.referee = check.match.referee;
            match.scoreA = check.match.scoreA;
            match.scoreB = check.match.scoreB;
            match.finished = check.match.finished;

            resetMatchForm();
            saveData('Матч обновлён');
            return;
        }

        state.data.matches.push({
            id: L.nextFreeId(state.data.matches),
            teamA: check.match.teamA,
            teamB: check.match.teamB,
            date: check.match.date,
            time: check.match.time,
            referee: check.match.referee,
            scoreA: check.match.scoreA,
            scoreB: check.match.scoreB,
            finished: check.match.finished
        });

        resetMatchForm();
        saveData('Матч добавлен');
    }

    /**
     * Отметка в карточке матча: игрок забил гол или получил карточку.
     * Повторное нажатие добавляет ещё одну такую же запись (дубль, вторая карточка).
     */
    function recordMatchEvent(matchId, teamId, player, type) {
        var match = findMatch(matchId);

        if (!match) {
            toast('Матч не найден', 'error');
            return;
        }

        if (!L.isEventType(type) || !player) {
            return;
        }

        var team = L.findTeam(state.data.teams, teamId);

        match.events = L.addEvent(match.events, teamId, player, type);

        saveData(L.eventLabel(type) + ': ' + player + (team ? ' (' + team.name + ')' : ''));
    }

    /** Убирает последнюю запись игрока в матче (гол или карточку). */
    function undoMatchEvent(matchId, teamId, player) {
        var match = findMatch(matchId);

        if (!match || !player) {
            return;
        }

        var last = lastPlayerEvent(match.events, teamId, player);

        if (!last) {
            toast('У игрока «' + player + '» пока нет записей');
            return;
        }

        match.events = L.removeLastEvent(match.events, teamId, player);
        saveData('Запись игрока «' + player + '» убрана (' + L.eventLabel(last.type) + ')');
    }

    /**
     * Сохранение счёта в карточке матча.
     * Пустые поля переводят матч в статус «предстоит» (счёт стирается).
     */
    function saveMatchScore(matchId) {
        var match = findMatch(matchId);

        if (!match) {
            toast('Матч не найден', 'error');
            return;
        }

        var scoreA = $('score-a-' + match.id);
        var scoreB = $('score-b-' + match.id);

        var check = L.validateMatchInput({
            teamA: match.teamA,
            teamB: match.teamB,
            date: match.date,
            time: match.time,
            scoreA: scoreA ? scoreA.value : '',
            scoreB: scoreB ? scoreB.value : ''
        }, state.data.teams);

        if (!check.ok) {
            toast(check.error, 'error');
            return;
        }

        match.scoreA = check.match.scoreA;
        match.scoreB = check.match.scoreB;
        match.finished = check.match.finished;

        saveData(check.match.finished
            ? 'Счёт матча сохранён'
            : 'Счёт очищен — матч снова предстоящий');
    }

    function reopenMatch(matchId) {
        var match = findMatch(matchId);

        if (!match) {
            return;
        }

        match.scoreA = null;
        match.scoreB = null;
        match.finished = false;

        saveData('Матч переоткрыт');
    }

    function deleteMatch(matchId) {
        var match = findMatch(matchId);

        if (!match) {
            return;
        }

        var question = 'Удалить матч ' + L.getTeamName(state.data.teams, match.teamA) + ' — ' +
            L.getTeamName(state.data.teams, match.teamB) + ' от ' + L.formatDate(match.date, 'numeric') + '?';

        if (!askConfirm(question)) {
            return;
        }

        state.data.matches = state.data.matches.filter(function (item) {
            return item.id !== match.id;
        });

        if (state.editingMatchId === match.id) {
            resetMatchForm();
        }

        if (state.openMatchId === match.id) {
            state.openMatchId = null;
        }

        saveData('Матч удалён');
    }

    /* ================================================================== */
    /* Игроки: добавление, переименование, удаление                       */
    /* ================================================================== */

    function handleAddPlayer(event) {
        event.preventDefault();

        var input = $('new-player-name');
        var team = L.findTeam(state.data.teams, state.selectedTeamId);

        if (!team) {
            setFieldError('player-form-error', 'Сначала откройте команду в списке');
            return;
        }

        var check = L.validatePlayerName(input ? input.value : '', team);

        if (!check.ok) {
            setFieldError('player-form-error', check.error);
            return;
        }

        team.players.push(check.value);

        if (input) {
            input.value = '';
        }

        setFieldError('player-form-error', '');
        saveData('Игрок добавлен в «' + team.name + '»');
    }

    function startPlayerRename(teamId, index) {
        state.editingPlayer = { teamId: L.toInt(teamId), index: L.toInt(index) };
        renderAdminPlayers();

        var input = $('player-rename-input');

        if (input) {
            input.focus();
        }
    }

    function cancelPlayerRename() {
        state.editingPlayer = null;
        renderAdminPlayers();
    }

    function savePlayerRename(teamId, index) {
        var team = L.findTeam(state.data.teams, teamId);
        var input = $('player-rename-input');

        if (!team || !input || index === null) {
            return;
        }

        var check = L.validatePlayerName(input.value, team, { ignoreIndex: index });

        if (!check.ok) {
            toast(check.error, 'error');
            input.focus();
            return;
        }

        var oldName = team.players[index];
        team.players[index] = check.value;

        // Записи игрока в матчах (голы и карточки) переносим на новое имя,
        // иначе в карточке матча появился бы «старый» игрок
        state.data.matches.forEach(function (match) {
            if (L.toInt(match.teamA) === team.id || L.toInt(match.teamB) === team.id) {
                match.events = L.renamePlayerEvents(match.events, team.id, oldName, check.value);
            }
        });

        // Фото игрока тоже переезжает на новое имя
        L.renamePlayerPhoto(state.data, team.id, oldName, check.value);

        // Игровой номер и принадлежность — тоже
        L.renamePlayerInfo(state.data, team.id, oldName, check.value);

        // Ручной пропуск матчей переезжает на новое имя вместе с игроком
        L.renameManualSuspension(state.data, team.id, oldName, check.value);

        state.editingPlayer = null;
        saveData('Имя игрока изменено');
    }

    function deletePlayer(teamId, index) {
        var team = L.findTeam(state.data.teams, teamId);

        if (!team || index === null || !team.players[index]) {
            return;
        }

        if (!askConfirm('Удалить игрока «' + team.players[index] + '» из команды «' + team.name + '»?')) {
            return;
        }

        var removed = team.players[index];

        team.players.splice(index, 1);
        state.editingPlayer = null;
        state.editingPlayerInfo = null;

        // Фото удалённого игрока убираем из данных (файл остаётся в истории репозитория)
        if (removed) {
            delete state.photoPreviews[L.getPhoto(state.data, team.id, removed)];
            L.removePhoto(state.data, team.id, removed);
            L.removePlayerInfo(state.data, team.id, removed);
            // Удалённому игроку пропускать нечего — ручной пропуск снимается
            // (игрок уже удалён из заявки, поэтому запись убирается по ключу напрямую)
            if (L.hasManualSuspension(state.data, team.id, removed)) {
                L.removeManualSuspension(state.data, team.id, removed);
            }
        }

        saveData('Игрок удалён');
    }

    /* ================================================================== */
    /* Сброс к демонстрационным данным                                    */
    /* ================================================================== */

    function resetData() {
        if (!askConfirm('Вернуть демонстрационные данные?\nВсе текущие команды, матчи и игроки будут заменены.')) {
            return;
        }

        state.data = L.createDefaultData();
        state.editingTeamId = null;
        state.editingMatchId = null;
        state.editingPlayer = null;
        state.editingPlayerInfo = null;
        state.selectedTeamId = null;
        state.openMatchId = null;
        state.photoPreviews = {};

        saveData('Загружены демонстрационные данные');
    }

    /**
     * Применяет данные из JSON-строки.
     * Публичного экспорта/импорта файлов в интерфейсе нет: резервные копии — это история
     * коммитов в репозитории, а копия перед заменой сохраняется кнопкой «Восстановить копию».
     * Функция остаётся как аварийный путь восстановления (FTApp.importData в консоли браузера).
     */
    function applyImport(text) {
        var result = L.parseImport(text);

        if (!result.ok) {
            toast(result.error, 'error');
            return false;
        }

        state.data = result.data;
        state.editingTeamId = null;
        state.editingMatchId = null;
        state.editingPlayer = null;
        state.editingPlayerInfo = null;
        state.selectedTeamId = null;
        state.openMatchId = null;
        state.photoPreviews = {};

        saveData('Данные загружены из файла');

        if (result.repaired) {
            toast('Часть данных была исправлена при загрузке', 'info');
        }

        return true;
    }

    /* ================================================================== */
    /* Обработчики событий (делегирование, без inline-скриптов)           */
    /* ================================================================== */

    function handleClick(event) {
        var element = event.target && event.target.closest ? event.target.closest('[data-action]') : null;

        if (!element) {
            return;
        }

        var action = element.getAttribute('data-action');
        var id = element.getAttribute('data-id');
        var teamId = element.getAttribute('data-team');
        var index = element.hasAttribute('data-index') ? L.toInt(element.getAttribute('data-index')) : null;

        if (action === 'navigate') {
            /* Переход по меню всегда закрывает открытый матч или команду и показывает список */
            applyRoute(element.getAttribute('data-page') || 'home', { matchId: null, teamId: null });
        } else if (action === 'go-back') {
            goBack();
        } else if (action === 'motion-toggle') {
            toggleMotion();
        } else if (action === 'toggle-menu') {
            var menu = $('mobile-menu');

            if (menu) {
                menu.classList.toggle('hidden');
            }
        } else if (action === 'filter') {
            state.matchesFilter = element.getAttribute('data-filter') || 'all';
            renderMatches();
            syncStatTiles();
        } else if (action === 'toggle-standings-columns') {
            state.standingsCompact = !state.standingsCompact;
            renderStandings();
        } else if (action === 'hide-banner') {
            var banner = $('data-warning');

            if (banner) {
                banner.hidden = true;
            }
        } else if (action === 'logout') {
            handleLogout();
        } else if (action === 'admin-tab') {
            showAdminTab(element.getAttribute('data-admin-tab'));
        } else if (action === 'reset-data') {
            resetData();
        } else if (action === 'team-rename') {
            startTeamRename(id);
        } else if (action === 'team-open') {
            openTeam(id);
        } else if (action === 'team-back') {
            closeTeam();
        } else if (action === 'match-open') {
            openMatch(id);
        } else if (action === 'match-back') {
            closeMatch();
        } else if (action === 'match-public-open') {
            openPublicMatch(id);
        } else if (action === 'match-public-back') {
            closePublicMatch();
        } else if (action === 'team-public-open') {
            openPublicTeam(id);
        } else if (action === 'team-public-back') {
            closePublicTeam();
        } else if (action === 'player-public-open') {
            openPublicPlayer(teamId, index);
        } else if (action === 'player-info-open') {
            startPlayerInfoEdit(teamId, index);
        } else if (action === 'player-ban-open') {
            startPlayerBanEdit(teamId, index);
        } else if (action === 'player-ban-cancel') {
            cancelPlayerBanEdit();
        } else if (action === 'player-ban-clear') {
            clearPlayerBan(teamId, index);
        } else if (action === 'match-ban-open') {
            startMatchBanEdit(id);
        } else if (action === 'match-ban-cancel') {
            cancelMatchBanEdit();
        } else if (action === 'match-ban-clear') {
            clearMatchBan(teamId, element.getAttribute('data-player'));
        } else if (action === 'player-info-cancel') {
            cancelPlayerInfoEdit();
        } else if (action === 'player-info-clear') {
            clearPlayerInfo(teamId, index);
        } else if (action === 'sort') {
            applySort(element.getAttribute('data-table'), element.getAttribute('data-key'));
        } else if (action === 'open-matches') {
            // Переход к матчам с нужным фильтром (например, «Завершено» с главной)
            state.matchesFilter = element.getAttribute('data-filter') || 'all';
            applyRoute('matches', { matchId: null, teamId: null });
        } else if (action === 'squad-toggle') {
            toggleTeamSquad(teamId);
        } else if (action === 'image-open') {
            openTeamImageViewer(teamId, index, element);
        } else if (action === 'image-close') {
            closeTeamImageViewer();
        } else if (action === 'image-prev') {
            stepTeamImageViewer(-1);
        } else if (action === 'image-next') {
            stepTeamImageViewer(1);
        } else if (action === 'team-image-remove') {
            removeTeamGalleryImage(teamId, index);
        } else if (action === 'match-event') {
            recordMatchEvent(id, teamId, element.getAttribute('data-player'), element.getAttribute('data-type'));
        } else if (action === 'match-event-undo') {
            undoMatchEvent(id, teamId, element.getAttribute('data-player'));
        } else if (action === 'team-save') {
            saveTeamRename(id);
        } else if (action === 'team-cancel-edit') {
            cancelTeamRename();
        } else if (action === 'team-delete') {
            deleteTeam(id);
        } else if (action === 'match-save-score') {
            saveMatchScore(id);
        } else if (action === 'match-reopen') {
            reopenMatch(id);
        } else if (action === 'match-edit') {
            startMatchEdit(id);
        } else if (action === 'match-cancel-edit') {
            resetMatchForm();
        } else if (action === 'match-delete') {
            deleteMatch(id);
        } else if (action === 'player-rename') {
            startPlayerRename(teamId, index);
        } else if (action === 'player-save') {
            savePlayerRename(teamId, index);
        } else if (action === 'player-cancel-edit') {
            cancelPlayerRename();
        } else if (action === 'player-delete') {
            deletePlayer(teamId, index);
        } else if (action === 'player-photo-remove') {
            removePlayerPhoto(teamId, index);
        } else if (action === 'team-photo-remove') {
            removeTeamPhoto(id);
        } else if (action === 'github-save-token') {
            saveTokenFromInput();
        } else if (action === 'github-forget-token') {
            forgetToken();
        } else if (action === 'github-check') {
            checkRepositoryAccess();
        } else if (action === 'github-publish') {
            publishNow();
        } else if (action === 'github-pull') {
            refreshDataFromRepository();
        } else if (action === 'github-restore-backup') {
            restoreLocalBackup();
        } else if (action === 'toggle-settings') {
            toggleAdminSettings();
        } else if (action === 'open-settings') {
            openAdminSettings();
        } else if (action === 'theme-publish') {
            publishTheme(element.getAttribute('data-theme'));
        } else if (action === 'theme-preview') {
            previewThemeOn(element.getAttribute('data-theme'));
        } else if (action === 'theme-preview-off') {
            previewThemeOff();
        }
    }

    function handleSubmit(event) {
        var form = event.target;
        var name = form && form.getAttribute ? form.getAttribute('data-form') : null;

        if (name === 'login') {
            handleAdminLogin(event);
        } else if (name === 'add-team') {
            handleAddTeam(event);
        } else if (name === 'match') {
            handleMatchSubmit(event);
        } else if (name === 'add-player') {
            handleAddPlayer(event);
        } else if (name === 'player-info') {
            handlePlayerInfoSubmit(event);
        } else if (name === 'discipline') {
            handleDisciplineSubmit(event);
        } else if (name === 'player-ban') {
            handlePlayerBanSubmit(event);
        } else if (name === 'match-ban') {
            handleMatchBanSubmit(event);
        }
    }

    function handleChange(event) {
        var target = event.target;

        if (!target) {
            return;
        }

        // Выбор файла с фото игрока: <input type="file" data-photo-team data-photo-index>
        // или эмблемы команды: <input type="file" data-photo-kind="team" data-photo-team>
        // или фотографий команды (можно несколько сразу): data-photo-kind="team-image"
        if (typeof target.hasAttribute === 'function' && target.hasAttribute('data-photo-team')) {
            var files = target.files || [];
            var photoTeam = L.toInt(target.getAttribute('data-photo-team'));
            var kind = target.getAttribute('data-photo-kind');

            if (kind === 'team-image') {
                uploadTeamImages(photoTeam, files);
            } else if (kind === 'team') {
                uploadTeamPhoto(photoTeam, files.length ? files[0] : null);
            } else {
                uploadPlayerPhoto(photoTeam, L.toInt(target.getAttribute('data-photo-index')),
                    files.length ? files[0] : null);
            }

            return;
        }

        if (!target.id) {
            return;
        }

        if (target.id === 'ban-team') {
            // Смена команды в форме ручного пропуска обновляет список её игроков
            state.banTeamId = L.toInt(target.value);

            var banMatch = findMatch(state.matchBanMatchId);

            if (banMatch) {
                renderAdminMatchBanForm(banMatch);

                var playerSelect = $('ban-player');

                if (playerSelect && typeof playerSelect.focus === 'function') {
                    playerSelect.focus();
                }
            }

            return;
        }

        if (target.id === 'github-auto') {
            sync.autoPublish = Boolean(target.checked);
            writeStoredValue(KEYS.autoPublish, sync.autoPublish ? '1' : '0');
            renderSyncStatus();

            if (sync.autoPublish && isDirty()) {
                schedulePublish();
            }
        }
    }

    function handleInput(event) {
        var target = event.target;

        if (!target || !target.id) {
            return;
        }

        if (target.id === 'team-search') {
            renderTeams();
        } else if (target.id === 'match-search') {
            renderMatches();
        } else if (target.id === 'admin-match-search') {
            renderAdminMatches();
        } else if (target.id === 'player-note') {
            // Счётчик символов у «принадлежности»: текст ограничен по длине
            var counter = $('player-note-count');

            if (counter) {
                counter.textContent = String(String(target.value || '').length);
            }
        }
    }

    /**
     * Стрелки ←/→ и клавиши Home/End переключают разделы админки, когда фокус
     * находится на кнопке раздела, — привычное поведение списка вкладок.
     */
    function handleKeydown(event) {
        // Полноэкранный просмотр фотографии: Esc закрывает, стрелки листают
        if (state.imageViewer) {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeTeamImageViewer();
                return;
            }

            if (event.key === 'ArrowLeft') {
                event.preventDefault();
                stepTeamImageViewer(-1);
                return;
            }

            if (event.key === 'ArrowRight') {
                event.preventDefault();
                stepTeamImageViewer(1);
                return;
            }
        }

        var target = event.target && event.target.closest ? event.target.closest('[data-admin-tab]') : null;

        if (!target || event.altKey || event.ctrlKey || event.metaKey) {
            return;
        }

        var tabs = qsa('[data-admin-tab]');
        var index = tabs.indexOf(target);
        var next = null;

        if (event.key === 'ArrowRight') {
            next = tabs[(index + 1) % tabs.length];
        } else if (event.key === 'ArrowLeft') {
            next = tabs[(index - 1 + tabs.length) % tabs.length];
        } else if (event.key === 'Home') {
            next = tabs[0];
        } else if (event.key === 'End') {
            next = tabs[tabs.length - 1];
        }

        if (!next) {
            return;
        }

        event.preventDefault();
        showAdminTab(next.getAttribute('data-admin-tab'), { focus: true });
    }

    function bindEvents() {
        document.addEventListener('click', handleClick);
        document.addEventListener('submit', handleSubmit);
        document.addEventListener('change', handleChange);
        document.addEventListener('input', handleInput);
        document.addEventListener('keydown', handleKeydown);

        // Картинки, которые не догрузились, повторяем сами (см. bindPhotoRetries)
        bindPhotoRetries();

        window.addEventListener('hashchange', function () {
            var parsed = parseHash();

            applyRoute(parsed.route, {
                updateHash: false,
                scroll: false,
                matchId: parsed.matchId,
                teamId: parsed.teamId,
                playerTeamId: parsed.playerTeamId,
                playerIndex: parsed.playerIndex,
                replace: true
            });
        });

        /* В фоновой вкладке кадры не идут: слежение за бликом и отсчёт до матча
           останавливаем, а при возвращении запускаем снова — иначе отклик замерзал
           бы на полуслове, а отсчёт не обновлялся бы к моменту показа. */
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) {
                stopNoteSheen();
                stopCountdowns();
            } else if (state.route === 'home') {
                startNoteSheen();
                startCountdowns();
            }
        });
    }

    /* ================================================================== */
    /* Запуск приложения                                                  */
    /* ================================================================== */

    function init() {
        // Защита от повторного запуска: обработчики событий не должны дублироваться
        if (state.initialized) {
            return;
        }

        state.initialized = true;
        state.storage = getStorage('local');

        var loaded = L.loadFromStorage(state.storage);

        state.data = loaded.data;
        state.dataFromStorage = !loaded.fresh;
        state.admin = readAdminSession();
        state.storageAvailable = !!state.storage;

        readSyncSettings();
        sync.client = createSyncClient();

        // Первый запуск: сразу фиксируем демонстрационные данные в хранилище
        if (loaded.fresh) {
            L.saveToStorage(state.storage, state.data);
        }

        if (loaded.repaired) {
            showDataBanner(loaded.reason);
        }

        bindEvents();
        applyMotion(); // класс reduce-motion ставим до первой отрисовки
        renderAll();
        renderMotionControl();

        var route = parseHash();

        applyRoute(route.route, {
            updateHash: false,
            matchId: route.matchId,
            teamId: route.teamId,
            playerTeamId: route.playerTeamId,
            playerIndex: route.playerIndex,
            replace: true
        });
        fillSyncInputs();
        renderSyncStatus();

        // Подтягиваем актуальные данные турнира из репозитория: страница только что
        // открылась, поэтому данные берём из самого свежего источника (Contents API)
        build.running = runningBuildVersion();
        pullFromRepository({ fresh: true });
        startRefreshTimer();

        /* Публичный API: нужен автотестам и удобен для отладки из консоли браузера */
        window.FTApp = {
            config: CONFIG,
            navigate: applyRoute,
            getData: function () {
                return state.data;
            },
            setData: function (data) {
                state.data = data;
                saveData();
            },
            getState: function () {
                return state;
            },
            isAdmin: function () {
                return state.admin;
            },
            login: function (password) {
                if (!L.adminPasswordMatches(password)) {
                    return false;
                }

                state.admin = true;
                writeAdminSession(true);
                applyRoute('admin');
                return true;
            },
            importData: applyImport,
            render: renderAll,
            /* Оформление сайта: используется автотестами и для отладки */
            theme: {
                current: activeTheme,
                published: publishedTheme,
                preview: previewThemeOn,
                previewOff: previewThemeOff,
                publish: publishTheme
            },
            /* Синхронизация с репозиторием: используется автотестами и для отладки */
            sync: {
                pull: pullFromRepository,
                publish: publishNow,
                check: checkRepositoryAccess,
                refresh: refreshDataFromRepository,
                isDirty: isDirty,
                status: renderSyncStatus,
                state: sync
            },
            /* Новая версия сайта: состояние, проверка и подмена перезагрузки для тестов */
            build: {
                state: build,
                check: checkBuildVersion,
                reload: function (impl) {
                    if (typeof impl === 'function') {
                        reloadPage = impl;
                    }

                    return reloadPage;
                }
            }
        };
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

