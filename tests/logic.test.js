/**
 * Юнит-тесты чистой логики (assets/js/logic.js).
 * Запуск: npm test   (встроенный тест-раннер Node.js, внешних зависимостей нет)
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../assets/js/logic.js');
const crypto = require('node:crypto');

/** Эталонный SHA-256 из Node.js: с ним сверяется своя реализация в logic.js. */
function sha256(text) {
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Простое «фальшивое» хранилище для проверки работы с localStorage. */
function fakeStorage(initial) {
    const map = new Map(Object.entries(initial || {}));

    return {
        getItem: (key) => (map.has(key) ? map.get(key) : null),
        setItem: (key, value) => map.set(key, String(value)),
        removeItem: (key) => map.delete(key),
        raw: map
    };
}

test('escapeHtml: экранирует опасные символы', () => {
    assert.equal(L.escapeHtml('<b>Спартак</b>'), '&lt;b&gt;Спартак&lt;/b&gt;');
    assert.equal(L.escapeHtml(`Том & "Джерри" 'x'`), 'Том &amp; &quot;Джерри&quot; &#39;x&#39;');
    assert.equal(L.escapeHtml(null), '');
    assert.equal(L.escapeHtml(undefined), '');
    assert.equal(L.escapeHtml(5), '5');
});

test('cleanText: убирает лишние пробелы и обрезает длину', () => {
    assert.equal(L.cleanText('  Реал   Мадрид  '), 'Реал Мадрид');
    assert.equal(L.cleanText('абвгде', 3), 'абв');
    assert.equal(L.cleanText(null), '');
});

test('toInt: приводит значения к целым числам', () => {
    assert.equal(L.toInt('42'), 42);
    assert.equal(L.toInt(7.9), 7);
    assert.equal(L.toInt(' 5 '), 5);
    assert.equal(L.toInt('abc'), null);
    assert.equal(L.toInt(''), null);
    assert.equal(L.toInt(null), null);
});

test('nextFreeId: выдаёт следующий свободный идентификатор', () => {
    assert.equal(L.nextFreeId([{ id: 1 }, { id: 5 }]), 6);
    assert.equal(L.nextFreeId([]), 1);
    assert.equal(L.nextFreeId([{ id: 'x' }, { id: 3 }]), 4);
});

test('parseISODate: локальная дата без сдвига часового пояса', () => {
    const date = L.parseISODate('2026-09-10');

    assert.equal(date.getFullYear(), 2026);
    assert.equal(date.getMonth(), 8);
    assert.equal(date.getDate(), 10);
    assert.equal(date.getHours(), 0);

    assert.equal(L.parseISODate('2026-02-31'), null, 'несуществующая дата отклоняется');
    assert.equal(L.parseISODate('10.09.2026'), null);
    assert.equal(L.parseISODate(''), null);
    assert.equal(L.parseISODate(null), null);
});

test('toISODate и todayISO: формат ГГГГ-ММ-ДД', () => {
    assert.equal(L.toISODate(new Date(2026, 0, 5)), '2026-01-05');
    assert.match(L.todayISO(), /^\d{4}-\d{2}-\d{2}$/);
});

test('formatDate: русские форматы и безопасный фолбэк', () => {
    assert.equal(L.formatDate('2026-09-10'), '10 сент.');
    assert.equal(L.formatDate('2026-09-10', 'long'), '10 сентября 2026');
    assert.equal(L.formatDate('2026-09-10', 'numeric'), '10.09.2026');
    assert.equal(L.formatDate('2026-05-01'), '1 мая');
    assert.equal(L.formatDate(''), 'Дата не указана');
    assert.equal(L.formatDate(null, 'long'), 'Дата не указана');
});

test('getTeamInitials: две буквы для любого названия', () => {
    assert.equal(L.getTeamInitials('Спартак'), 'СП');
    assert.equal(L.getTeamInitials('ЦСКА'), 'ЦС');
    assert.equal(L.getTeamInitials('Реал Мадрид'), 'РМ');
    assert.equal(L.getTeamInitials('  Динамо  '), 'ДИ');
    assert.equal(L.getTeamInitials(''), '?');
    assert.equal(L.getTeamInitials(null), '?');
});

test('badgeColorForTeam: цвет стабилен и укладывается в палитру', () => {
    assert.equal(L.badgeColorForTeam(1), L.badgeColorForTeam(1));
    assert.ok(L.BADGE_COLORS.includes(L.badgeColorForTeam(37)));
    assert.ok(L.BADGE_COLORS.includes(L.badgeColorForTeam('abc')));
});

test('validateTeamName: пустое имя, дубликат, обрезка длины, переименование', () => {
    const teams = [{ id: 1, name: 'Спартак' }, { id: 2, name: 'Зенит' }];

    assert.equal(L.validateTeamName('', teams).ok, false);
    assert.equal(L.validateTeamName('   ', teams).ok, false);
    assert.equal(L.validateTeamName('зенит', teams).error, 'Команда с таким названием уже есть');
    assert.equal(L.validateTeamName('Зенит', teams, { ignoreId: 2 }).ok, true, 'себя переименовывать можно');
    assert.equal(L.validateTeamName('а'.repeat(31), teams).value.length, 30, 'длинное имя обрезается');
    assert.deepEqual(L.validateTeamName('  Динамо   Минск ', teams), { ok: true, value: 'Динамо Минск' });
});

test('validatePlayerName: пустое имя и дубликат внутри команды', () => {
    const team = { id: 1, name: 'Спартак', players: ['Иванов А.'] };

    assert.equal(L.validatePlayerName('', team).ok, false);
    assert.equal(L.validatePlayerName('иванов а.', team).ok, false);
    assert.equal(L.validatePlayerName('Иванов А.', team, { ignoreIndex: 0 }).ok, true);
    assert.equal(L.validatePlayerName('Петров П.', team).ok, true);
});

test('normalizeScore: допустим пустой ввод или целое 0…99', () => {
    assert.equal(L.normalizeScore(''), null);
    assert.equal(L.normalizeScore('   '), null);
    assert.equal(L.normalizeScore(null), null);
    assert.equal(L.normalizeScore('0'), 0);
    assert.equal(L.normalizeScore(7), 7);
    assert.ok(Number.isNaN(L.normalizeScore('3.5')));
    assert.ok(Number.isNaN(L.normalizeScore('-1')));
    assert.ok(Number.isNaN(L.normalizeScore('abc')));
    assert.ok(Number.isNaN(L.normalizeScore('100')));
});

test('validateMatchInput: все проверки формы матча', () => {
    const teams = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
    const base = { teamA: 1, teamB: 2, date: '2026-09-20', scoreA: '', scoreB: '' };

    assert.equal(L.validateMatchInput(Object.assign({}, base, { teamA: '' }), teams).ok, false);
    assert.equal(L.validateMatchInput(Object.assign({}, base, { teamA: 99 }), teams).error, 'Выберите первую команду');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { teamB: '' }), teams).error, 'Выберите вторую команду');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { teamB: 1 }), teams).error, 'Команды должны быть разными');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { date: '31.12.2026' }), teams).error, 'Укажите дату матча');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { scoreA: '2' }), teams).error,
        'Заполните счёт обеих команд или оставьте оба поля пустыми');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { scoreA: '2', scoreB: 'x' }), teams).ok, false);

    const upcoming = L.validateMatchInput(base, teams);
    assert.equal(upcoming.ok, true);
    assert.equal(upcoming.match.finished, false);
    assert.equal(upcoming.match.scoreA, null);

    const finished = L.validateMatchInput(Object.assign({}, base, { scoreA: '3', scoreB: '0' }), teams);
    assert.equal(finished.match.finished, true);
    assert.deepEqual([finished.match.scoreA, finished.match.scoreB], [3, 0]);

    // Время необязательно, но если указано — приводится к «ЧЧ:ММ»
    assert.equal(L.validateMatchInput(base, teams).match.time, '');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { time: '9:5' }), teams).match.time, '09:05');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { time: '25:00' }), teams).error,
        'Время матча указывается как ЧЧ:ММ');

    // Судья матча — необязательное поле: пустое значение допустимо, лишние пробелы убираются
    assert.equal(L.validateMatchInput(base, teams).match.referee, '', 'судья не указан');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { referee: '  Иванов  Иван  Иванович ' }), teams)
        .match.referee, 'Иванов Иван Иванович');
    assert.equal(L.validateMatchInput(Object.assign({}, base, { referee: 'И. И. Иванов' }), teams).match.referee,
        'И. И. Иванов', 'фамилия с инициалами тоже подходит');
});

test('normalizeMatchTime: время матча приводится к «ЧЧ:ММ», мусор отбрасывается', () => {
    assert.equal(L.normalizeMatchTime('19:30'), '19:30');
    assert.equal(L.normalizeMatchTime('9:5'), '09:05');
    assert.equal(L.normalizeMatchTime('19:30:00'), '19:30', 'значение поля времени в браузере');
    assert.equal(L.normalizeMatchTime(' 19:30 '), '19:30');
    assert.equal(L.normalizeMatchTime('24:00'), '');
    assert.equal(L.normalizeMatchTime('19:60'), '');
    assert.equal(L.normalizeMatchTime(''), '');
    assert.equal(L.normalizeMatchTime(null), '');
    assert.equal(L.normalizeMatchTime(1930), '');
    assert.equal(L.normalizeMatchTime('вечером'), '');
});

test('matchStart и formatMatchWhen: дата со временем и без', () => {
    const withTime = L.matchStart({ date: '2026-10-06', time: '19:30' });

    assert.equal(withTime.getFullYear(), 2026);
    assert.equal(withTime.getMonth(), 9);
    assert.equal(withTime.getDate(), 6);
    assert.equal(withTime.getHours(), 19);
    assert.equal(withTime.getMinutes(), 30);

    const noTime = L.matchStart({ date: '2026-10-06' });

    assert.equal(noTime.getHours(), 0, 'без времени матч относится к началу дня');
    assert.equal(L.matchStart({ date: '' }), null);
    assert.equal(L.matchStart(null), null);

    assert.equal(L.formatMatchWhen({ date: '2026-10-06', time: '19:30' }, 'long'), '6 октября 2026, 19:30');
    assert.equal(L.formatMatchWhen({ date: '2026-10-06' }, 'long'), '6 октября 2026');
    assert.equal(L.formatMatchWhen({}, 'long'), 'Дата не указана');
});

test('countdownLabel: отсчёт до матча словами', () => {
    const now = new Date(2026, 9, 2, 12, 0, 0);
    const countdown = (date, time) => L.countdownLabel({ date, time }, now);

    // Матч через несколько дней: считаем календарные дни, а не часы
    assert.equal(countdown('2026-10-06', ''), 'через 4 дня');
    assert.equal(countdown('2026-10-03', ''), 'завтра');
    assert.equal(countdown('2026-10-03', '19:30'), 'завтра в 19:30');
    assert.equal(countdown('2026-10-02', ''), 'сегодня', 'время не назначено');
    assert.equal(countdown('2026-10-02', '15:00'), 'через 3 часа');
    assert.equal(countdown('2026-10-02', '13:05'), 'через 1 час');
    assert.equal(countdown('2026-10-02', '12:20'), 'через 20 минут');
    assert.equal(countdown('2026-10-02', '12:05'), 'через 5 минут');
    assert.equal(countdown('2026-10-02', '12:00'), 'вот-вот начнётся');

    // Матч уже начался или дата неизвестна — отсчёт не показываем
    assert.equal(countdown('2026-10-02', '11:59'), '');
    assert.equal(countdown('2026-10-01', '19:30'), '');
    assert.equal(countdown('', '19:30'), '');

    // Окончания: 1 день, 2 дня, 5 дней, 11 дней
    assert.equal(countdown('2026-10-03', '09:00'), 'завтра в 09:00');
    assert.equal(countdown('2026-10-04', ''), 'через 2 дня');
    assert.equal(countdown('2026-10-07', ''), 'через 5 дней');
    assert.equal(countdown('2026-10-13', ''), 'через 11 дней');
});

test('countdownParts: дни и отдельно часы, минуты и секунды', () => {
    const now = new Date(2026, 9, 2, 12, 0, 0);
    const parts = (date, time) => L.countdownParts({ date, time }, now);

    // До матча больше суток: дни идут отдельной величиной, часы/минуты/секунды — своими
    assert.deepEqual(parts('2026-10-06', '19:30'),
        { days: 4, hours: 7, minutes: 30, seconds: 0, total: 4 * 86400 + 7 * 3600 + 30 * 60 });
    assert.deepEqual(parts('2026-10-03', '19:30'),
        { days: 1, hours: 7, minutes: 30, seconds: 0, total: 86400 + 7 * 3600 + 30 * 60 });

    // Остались только часы: дни не показываются вовсе
    assert.deepEqual(parts('2026-10-02', '13:05'),
        { days: 0, hours: 1, minutes: 5, seconds: 0, total: 3900 });
    assert.deepEqual(parts('2026-10-02', '12:03'),
        { days: 0, hours: 0, minutes: 3, seconds: 0, total: 180 });
    assert.deepEqual(parts('2026-10-02', '12:00'),
        { days: 0, hours: 0, minutes: 0, seconds: 0, total: 0 }, 'матч начинается прямо сейчас');

    // Секунды берутся из остатка, а не округляются: «через полминуты» — 30 секунд
    const halfMinute = L.countdownParts({ date: '2026-10-02', time: '12:00' },
        new Date(2026, 9, 2, 11, 59, 30));

    assert.deepEqual(halfMinute, { days: 0, hours: 0, minutes: 0, seconds: 30, total: 30 });

    // Времени начала нет: секунды отсчитывать не от чего — счётчик слов на месте
    assert.equal(parts('2026-10-06', ''), null);
    assert.equal(parts('', '19:30'), null);
    assert.equal(parts('2026-10-02', '11:00'), null, 'время начала уже прошло');
    assert.equal(parts('2026-10-01', '19:30'), null, 'матч вчера');

    // Сыгранный матч — считать не до чего, даже если счёт внесли заранее
    assert.equal(L.countdownParts({ date: '2026-10-06', time: '19:30', finished: true, scoreA: 1, scoreB: 0 }, now), null);
});

test('sha256Hex: отпечаток совпадает со стандартным SHA-256', () => {
    // Своя реализация нужна, чтобы сайт работал без внешних библиотек
    // (CSP запрещает CDN). Сверяем её со стандартом из Node.js.
    const samples = [
        '', 'a', 'abc', 'образец строки', 'пароль', '🙂 эмодзи',
        'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(63), 'x'.repeat(64), 'x'.repeat(65),
        'y'.repeat(120), 'Н'.repeat(300)
    ];

    samples.forEach((sample) => {
        assert.equal(L.sha256Hex(sample), sha256(sample), 'строка ' + JSON.stringify(sample));
    });

    assert.equal(L.sha256Hex(undefined), sha256(''), 'пустое значение не ломает сверку');
});

test('passwordMatches: пароль сверяется по солёному отпечатку', () => {
    // Настоящий пароль в репозитории не хранится — проверяем механизм
    // на своём образце (он же используется тестами страницы).
    const salt = 'образец-соли';
    const password = 'образец-пароля';
    const hash = sha256(salt + ':' + password);

    assert.equal(L.passwordMatches(password, salt, hash), true);
    assert.equal(L.passwordMatches(password + ' ', salt, hash), false, 'лишний пробел не подходит');
    assert.equal(L.passwordMatches(password.toUpperCase(), salt, hash), false, 'регистр пароля важен');
    assert.equal(L.passwordMatches('', salt, hash), false);
    assert.equal(L.passwordMatches(undefined, salt, hash), false);
    assert.equal(L.passwordMatches(password, 'другая-соль', hash), false, 'соль входит в отпечаток');
    assert.equal(L.passwordMatches(password, salt, hash.toUpperCase()), true, 'регистр отпечатка не важен');
    assert.equal(L.passwordMatches(password, salt, ''), false, 'без отпечатка вход закрыт');
    assert.equal(L.passwordMatches(password, salt, undefined), false);
});

test('adminPasswordMatches: соль и отпечаток берутся из настроек сайта', () => {
    const salt = 'настройки-соли';
    const password = 'настройки-пароля';
    const saved = globalThis.FT_CONFIG;

    globalThis.FT_CONFIG = { admin: { passwordSalt: salt, passwordHash: sha256(salt + ':' + password) } };

    try {
        assert.equal(L.adminPasswordMatches(password), true, 'верный пароль пускает в панель');
        assert.equal(L.adminPasswordMatches(password + '!'), false);
        assert.equal(L.adminPasswordMatches('admin'), false, 'прежний пароль по умолчанию не действует');
        assert.equal(L.adminPasswordMatches(''), false);
        assert.equal(L.adminPasswordMatches(undefined), false);
    } finally {
        globalThis.FT_CONFIG = saved;
    }

    // Настроек нет — вход закрыт для всех (лучше закрыто, чем открыто)
    globalThis.FT_CONFIG = {};

    try {
        assert.equal(L.adminPasswordMatches(password), false);
    } finally {
        globalThis.FT_CONFIG = saved;
    }
});

test('computeStandings: очки, разница мячей и места команд', () => {
    const data = L.createDefaultData();
    const rows = L.computeStandings(data.teams, data.matches);

    assert.deepEqual(rows.map((row) => row.name), ['Спартак', 'Динамо', 'ЦСКА', 'Локомотив']);
    assert.deepEqual(rows.map((row) => row.points), [3, 1, 1, 0]);

    const spartak = rows[0];
    assert.equal(spartak.played, 1);
    assert.equal(spartak.wins, 1);
    assert.equal(spartak.goalsFor, 2);
    assert.equal(spartak.goalsAgainst, 1);
    assert.equal(spartak.goalDiff, 1);
    assert.equal('form' in spartak, false, 'формы команды в таблице больше нет');
});

test('computeStandings: сортировка по разнице мячей и по названию', () => {
    const teams = [{ id: 1, name: 'Бета' }, { id: 2, name: 'Альфа' }, { id: 3, name: 'Гамма' }];
    // «Бета» и «Альфа» набирают абсолютно одинаковые показатели — порядок решает название
    const matches = [
        { id: 1, teamA: 1, teamB: 3, scoreA: 4, scoreB: 0, date: '2026-09-01', finished: true },
        { id: 2, teamA: 2, teamB: 3, scoreA: 4, scoreB: 0, date: '2026-09-02', finished: true },
        { id: 3, teamA: 1, teamB: 2, scoreA: 1, scoreB: 1, date: '2026-09-03', finished: true },
        { id: 4, teamA: 2, teamB: 1, scoreA: 0, scoreB: 0, date: '2026-09-04', finished: false }
    ];

    const rows = L.computeStandings(teams, matches);
    const alfa = rows.find((row) => row.name === 'Альфа');
    const beta = rows.find((row) => row.name === 'Бета');

    assert.deepEqual([alfa.points, alfa.goalDiff, alfa.goalsFor], [4, 4, 5]);
    assert.deepEqual([beta.points, beta.goalDiff, beta.goalsFor], [4, 4, 5]);
    assert.deepEqual(rows.map((row) => row.name), ['Альфа', 'Бета', 'Гамма'], 'при полном равенстве — по алфавиту');
    assert.equal(alfa.played, 2, 'незавершённый матч не учитывается');
    assert.equal(rows[2].points, 0);
    assert.deepEqual(rows.map((row) => row.place), [1, 2, 3]);
});

test('computeStandings: матч с несуществующей командой игнорируется', () => {
    const teams = [{ id: 1, name: 'A', players: [] }];
    const rows = L.computeStandings(teams, [{ id: 9, teamA: 1, teamB: 42, scoreA: 3, scoreB: 0, finished: true }]);

    assert.equal(rows.length, 1);
    assert.equal(rows[0].played, 0);
});

test('getStats: сводка по данным', () => {
    const stats = L.getStats(L.createDefaultData());

    assert.deepEqual(stats, { teams: 4, matches: 4, players: 9, finished: 2, upcoming: 2, goals: 5 });
});

test('sortMatches и selectMatches: порядок и фильтры', () => {
    const matches = [
        { id: 1, teamA: 1, teamB: 2, date: '2026-09-10', scoreA: 2, scoreB: 1, finished: true },
        { id: 2, teamA: 1, teamB: 2, date: '2026-10-10', scoreA: null, scoreB: null, finished: false },
        { id: 3, teamA: 1, teamB: 2, date: '', scoreA: null, scoreB: null, finished: false }
    ];

    assert.deepEqual(L.sortMatches(matches, 'asc').map((m) => m.id), [1, 2, 3], 'матч без даты уходит в конец');
    assert.deepEqual(L.sortMatches(matches, 'desc').map((m) => m.id), [2, 1, 3]);
    assert.deepEqual(L.selectMatches(matches, 'finished').map((m) => m.id), [1]);
    assert.deepEqual(L.selectMatches(matches, 'upcoming').map((m) => m.id), [2, 3]);
    assert.equal(L.selectMatches(matches, 'all').length, 3);
    assert.equal(matches[0].id, 1, 'исходный массив не мутируется (было побочным эффектом в старой версии)');

    // В один день порядок задаёт время начала: расписание дня читается сверху вниз
    const sameDay = [
        { id: 1, teamA: 1, teamB: 2, date: '2026-10-10', time: '19:30', finished: false },
        { id: 2, teamA: 1, teamB: 2, date: '2026-10-10', time: '12:00', finished: false },
        { id: 3, teamA: 1, teamB: 2, date: '2026-10-10', finished: false }
    ];

    assert.deepEqual(L.sortMatches(sameDay, 'asc').map((m) => m.id), [3, 2, 1],
        'матч без времени считается началом дня');
    assert.deepEqual(L.sortMatches(sameDay, 'desc').map((m) => m.id), [1, 2, 3]);
    assert.deepEqual(L.selectMatches(sameDay, 'upcoming').map((m) => m.id), [3, 2, 1],
        'предстоящие идут как расписание: ближайший первым');
});

test('searchMatches: поиск по части названия команды', () => {
    const teams = [
        { id: 1, name: 'Ветераны МГК' },
        { id: 2, name: 'ФК Моцарт' },
        { id: 3, name: 'Большой Театр' }
    ];
    const matches = [
        { id: 1, teamA: 1, teamB: 2, date: '2026-09-07' },
        { id: 2, teamA: 3, teamB: 1, date: '2026-09-14' },
        { id: 3, teamA: 2, teamB: 3, date: '2026-09-21' }
    ];

    // Пустой запрос и одни пробелы ничего не отсеивают
    assert.equal(L.searchMatches(matches, teams, '').length, 3);
    assert.equal(L.searchMatches(matches, teams, '   ').length, 3);
    assert.deepEqual(L.searchMatches(null, teams, 'Моц'), [], 'нет списка матчей — пустой результат');

    // Часть названия, регистр не важен
    assert.deepEqual(L.searchMatches(matches, teams, 'ветер').map((m) => m.id), [1, 2]);
    assert.deepEqual(L.searchMatches(matches, teams, 'МОЦАРТ').map((m) => m.id), [1, 3]);

    // Матч находится по любой из двух команд, «часть слова» тоже подходит
    assert.deepEqual(L.searchMatches(matches, teams, 'Театр').map((m) => m.id), [2, 3]);
    assert.deepEqual(L.searchMatches(matches, teams, 'ФК').map((m) => m.id), [1, 3]);

    // Ничего не нашлось
    assert.deepEqual(L.searchMatches(matches, teams, 'зенит'), []);
    assert.equal(matches.length, 3, 'исходный список матчей не меняется');
});

test('teamMatches: матчи одной команды — прошедшие, затем предстоящие', () => {
    const matches = [
        { id: 1, teamA: 1, teamB: 2, date: '2026-09-10', scoreA: 2, scoreB: 1, finished: true },
        { id: 2, teamA: 3, teamB: 4, date: '2026-09-11', scoreA: 1, scoreB: 1, finished: true },
        { id: 3, teamA: 1, teamB: 3, date: '2026-09-20', scoreA: null, scoreB: null, finished: false },
        { id: 4, teamA: 1, teamB: 4, date: '2026-09-13', scoreA: 0, scoreB: 3, finished: true },
        { id: 5, teamA: 1, teamB: 4, date: '2026-09-25', scoreA: null, scoreB: null, finished: false }
    ];

    // Прошедшие — от новых к старым (13-е раньше 10-го), затем предстоящие по дате
    assert.deepEqual(L.teamMatches(matches, 1).map((m) => m.id), [4, 1, 3, 5]);
    assert.deepEqual(L.teamMatches(matches, 3).map((m) => m.id), [2, 3], 'только матчи этой команды');
    assert.deepEqual(L.teamMatches(matches, '1').map((m) => m.id), [4, 1, 3, 5], 'id строкой тоже подходит');
    assert.deepEqual(L.teamMatches(matches, 9).map((m) => m.id), [], 'у неизвестной команды матчей нет');
    assert.deepEqual(L.teamMatches(null, 1), [], 'нет списка матчей — пустой результат');
    assert.equal(matches.length, 5, 'исходный список не меняется');
});

test('фото игроков: запись, чтение, перенос при переименовании и очистка', () => {
    const data = L.createDefaultData();
    const path = 'assets/photos/ivanov-a-1a2b3c.jpg';

    assert.equal(L.photoKey(1, 'Иванов А.'), '1|иванов а.', 'ключ — команда и имя в нижнем регистре');
    assert.equal(L.getPhoto(data, 1, 'Иванов А.'), '', 'фото ещё нет');
    assert.equal(L.hasPhoto(data, 1, 'Иванов А.'), false);

    L.setPhoto(data, 1, 'Иванов А.', path);
    assert.equal(L.getPhoto(data, 1, 'Иванов А.'), path);
    assert.equal(L.getPhoto(data, 1, 'иванов а.'), path, 'регистр имени не важен');
    assert.equal(L.hasPhoto(data, 1, 'Иванов А.'), true);
    assert.equal(L.getPhoto(data, 2, 'Иванов А.'), '', 'у другой команды своё фото');

    // Пути проверяются: всё, кроме файла внутри папки фотографий, отбрасывается
    assert.equal(L.isValidPhotoPath('assets/photos/ok-name.jpg'), true);
    assert.equal(L.isValidPhotoPath('../secrets.jpg'), false);
    assert.equal(L.isValidPhotoPath('/assets/photos/ok.jpg'), false);
    assert.equal(L.isValidPhotoPath('assets/photos/ok.jpg?x=1'), false);
    assert.equal(L.isValidPhotoPath('javascript:alert(1)'), false);
    assert.equal(L.isValidPhotoPath('assets/photos/плохое имя.jpg'), false);
    assert.equal(L.isValidPhotoPath('х'.repeat(L.CONFIG.maxPhotoPathLength)), false);
    assert.equal(L.isValidPhotoPath(42), false);

    L.setPhoto(data, 1, 'Иванов А.', 'http://чужой-сайт/x.jpg');
    assert.equal(L.getPhoto(data, 1, 'Иванов А.'), '', 'недопустимый путь не сохраняется');

    // Переименование игрока переносит фото на новое имя
    L.setPhoto(data, 1, 'Иванов А.', path);
    L.renamePlayerPhoto(data, 1, 'Иванов А.', 'Иванов-старший');
    assert.equal(L.getPhoto(data, 1, 'Иванов-старший'), path);
    assert.equal(L.getPhoto(data, 1, 'Иванов А.'), '');

    // Удаление игрока и команды
    L.setPhoto(data, 3, 'Смирнов Д.', path);
    L.removePhoto(data, 3, 'Смирнов Д.');
    assert.equal(L.getPhoto(data, 3, 'Смирнов Д.'), '');

    L.setPhoto(data, 2, 'Кузнецов К.', path);
    L.setPhoto(data, 2, 'Попов П.', path);
    L.removeTeamPhotos(data, 2);
    assert.equal(L.getPhoto(data, 2, 'Кузнецов К.'), '', 'фото команды удалены');
    assert.equal(L.getPhoto(data, 2, 'Попов П.'), '');
    assert.equal(L.getPhoto(data, 3, 'Смирнов Д.'), '', 'чужие фото не задеты');
});

test('нормализация фото: валидные пути остаются, «мусор» и фото ушедших игроков отбрасываются', () => {
    const result = L.normalizeData({
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.'] },
            { id: 2, name: 'Зенит', players: [] }
        ],
        matches: [],
        photos: {
            '1|Иванов А.': 'assets/photos/ivanov-a-1a2b3c.jpg',
            '1|Ушедший У.': 'assets/photos/gone-111111.jpg',
            '2|Кто-то': 'assets/photos/nobody-222222.jpg',
            '1|Иванов А.2': '../etc/passwd',
            'нет|ключа': 'assets/photos/x-333333.jpg'
        }
    });

    assert.deepEqual(Object.keys(result.data.photos), ['1|иванов а.'], 'осталось только фото игрока из заявки');
    assert.equal(result.data.photos['1|иванов а.'], 'assets/photos/ivanov-a-1a2b3c.jpg');
    assert.equal(result.repaired, true, 'отброшенные записи — это исправление данных');
    assert.equal(result.data.version, L.CONFIG.dataVersion);

    // Старый файл без карты фото грузится без предупреждений
    const legacy = L.normalizeData({ teams: [{ id: 1, name: 'A', players: ['X'] }], matches: [] });
    assert.deepEqual(legacy.data.photos, {});
    assert.equal(legacy.repaired, false, 'отсутствие фото — не повреждение данных');
});

test('экспорт и импорт данных переносят фото', () => {
    const data = L.createDefaultData();

    L.setPhoto(data, 1, 'Иванов А.', 'assets/photos/ivanov-a-1a2b3c.jpg');
    L.setTeamPhoto(data, 1, 'assets/photos/team-spartak-4d5e6f.jpg');

    const text = L.serializeData(data);

    assert.ok(text.indexOf('assets/photos/ivanov-a-1a2b3c.jpg') !== -1, 'путь к фото попал в экспорт');
    assert.ok(text.indexOf('assets/photos/team-spartak-4d5e6f.jpg') !== -1, 'эмблема команды попала в экспорт');

    const imported = L.parseImport(text);
    assert.equal(imported.ok, true);
    assert.equal(L.getPhoto(imported.data, 1, 'Иванов А.'), 'assets/photos/ivanov-a-1a2b3c.jpg');
    assert.equal(L.getTeamPhoto(imported.data, 1), 'assets/photos/team-spartak-4d5e6f.jpg');
});

test('эмблема команды: запись, чтение, удаление и нормализация', () => {
    const data = L.createDefaultData();
    const path = 'assets/photos/team-spartak-33abcd.jpg';

    assert.equal(L.teamPhotoKey(1), '1');
    assert.equal(L.getTeamPhoto(data, 1), '', 'эмблемы ещё нет');
    assert.equal(L.hasTeamPhoto(data, 1), false);

    L.setTeamPhoto(data, 1, path);
    assert.equal(L.getTeamPhoto(data, 1), path);
    assert.equal(L.hasTeamPhoto(data, 1), true);
    assert.equal(L.getTeamPhoto(data, 2), '', 'у другой команды своя эмблема');

    // Недопустимый путь не сохраняется
    L.setTeamPhoto(data, 1, 'team-spartak.png');
    assert.equal(L.getTeamPhoto(data, 1), '');

    // Нормализация: остаются только эмблемы существующих команд с корректным путём
    const result = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: [] }, { id: 2, name: 'Зенит', players: [] }],
        matches: [],
        teamPhotos: {
            '1': 'assets/photos/team-spartak-33abcd.jpg',
            '9': 'assets/photos/team-gone-111111.jpg',
            '2': '../evil.jpg'
        }
    });

    assert.deepEqual(result.data.teamPhotos, { '1': 'assets/photos/team-spartak-33abcd.jpg' });
    assert.equal(result.repaired, true, 'отброшенные эмблемы — исправление данных');
    assert.equal(result.data.version, L.CONFIG.dataVersion);

    // Удаление и данные без карты эмблем загружаются без предупреждений
    L.removeTeamPhoto(data, 1);
    assert.equal(L.getTeamPhoto(data, 1), '');
    assert.equal(L.normalizeData({ teams: [{ id: 1, name: 'A', players: [] }], matches: [] }).repaired, false);
});
test('данные игрока: игровой номер и принадлежность (даты рождения нет)', () => {
    const data = L.createDefaultData();

    // В демонстрационных данных один игрок уже заполнен — так видно формат
    assert.deepEqual(L.getPlayerInfo(data, 1, 'Иванов А.'), {
        number: 10,
        note: 'Школа №5, первый тренер — Петров И. До 2023 года играл за «Динамо».'
    });
    assert.equal(L.hasPlayerInfo(data, 1, 'Иванов А.'), true);
    assert.equal(L.hasPlayerInfo(data, 1, 'петров п.'), false, 'регистр имени не важен, данных нет');
    assert.deepEqual(L.getPlayerInfo(data, 2, 'Иванов А.'), { number: '', note: '' });

    // Запись, чтение и удаление. Поле birthDate из старой формы больше не хранится —
    // даже если оно пришло, в данных его не будет.
    L.setPlayerInfo(data, 1, 'Петров П.', { number: '7', birthDate: '2010-12-31', note: '  Школа №7,\n\n тренер Сидоров ' });
    assert.deepEqual(L.getPlayerInfo(data, 1, 'Петров П.'), {
        number: 7,
        note: 'Школа №7,\nтренер Сидоров'
    });
    assert.deepEqual(data.playerInfo['1|петров п.'], { note: 'Школа №7,\nтренер Сидоров', number: 7 });

    // Номер записывается и без остальных данных; «мусор» вместо номера не сохраняется
    L.setPlayerInfo(data, 1, 'Сидоров С.', { number: 99, note: '' });
    assert.deepEqual(L.getPlayerInfo(data, 1, 'Сидоров С.'), { number: 99, note: '' });
    assert.equal(L.hasPlayerInfo(data, 1, 'Сидоров С.'), true, 'одного номера достаточно');

    L.setPlayerInfo(data, 1, 'Сидоров С.', { number: 100, note: '' });
    assert.equal(data.playerInfo['1|сидоров с.'], undefined, 'номер больше 99 не сохраняется');

    // Пустые значения убирают запись целиком
    L.setPlayerInfo(data, 1, 'Петров П.', { note: '' });
    assert.equal(data.playerInfo['1|петров п.'], undefined);

    L.setPlayerInfo(data, 1, 'Петров П.', { note: 'только текст' });
    assert.equal(L.getPlayerInfo(data, 1, 'Петров П.').number, '', 'номер не задан — пустое значение');
    L.removePlayerInfo(data, 1, 'Петров П.');
    assert.equal(L.hasPlayerInfo(data, 1, 'Петров П.'), false);

    // Переименование переносит данные, удаление команды — убирает
    L.setPlayerInfo(data, 1, 'Петров П.', { number: 3, note: 'школа' });
    L.renamePlayerInfo(data, 1, 'Петров П.', 'Петров Пётр');
    assert.equal(L.getPlayerInfo(data, 1, 'Петров Пётр').note, 'школа');
    assert.equal(L.getPlayerInfo(data, 1, 'Петров Пётр').number, 3, 'номер переехал вместе с данными');
    assert.equal(L.hasPlayerInfo(data, 1, 'Петров П.'), false);

    L.setPlayerInfo(data, 2, 'Кузнецов К.', { number: 12, note: 'клуб' });
    L.removeTeamPlayerInfo(data, 2);
    assert.equal(L.hasPlayerInfo(data, 2, 'Кузнецов К.'), false, 'данные команды убраны');
    assert.equal(L.hasPlayerInfo(data, 1, 'Иванов А.'), true, 'чужие данные не задеты');
    assert.equal(L.getPlayerInfo(data, 1, 'Иванов А.').number, 10, 'и номер тоже не задет');

    // Номер 0 — допустимый номер: он тоже переезжает при переименовании
    L.setPlayerInfo(data, 1, 'Сидоров С.', { number: 0, note: '' });
    assert.equal(L.hasPlayerInfo(data, 1, 'Сидоров С.'), true, 'нулевой номер считается данными');
    L.renamePlayerInfo(data, 1, 'Сидоров С.', 'Сидоров Сергей');
    assert.equal(L.getPlayerInfo(data, 1, 'Сидоров Сергей').number, 0, 'нулевой номер не потерялся');
});

test('дата рождения из прежних версий данных отбрасывается', () => {
    // Данные версии 10 хранили дату рождения в карточке игрока — теперь поля нет
    const result = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: ['Иванов А.'] }],
        matches: [],
        playerInfo: { '1|иванов а.': { number: 10, birthDate: '2011-04-18', note: 'школа' } }
    });

    assert.deepEqual(result.data.playerInfo, { '1|иванов а.': { note: 'школа', number: 10 } },
        'дата рождения не попала в данные');
    assert.deepEqual(Object.keys(result.data.playerInfo['1|иванов а.']).sort(), ['note', 'number']);
    assert.equal(result.repaired, true, 'отброшенное поле — исправление данных');

    // Прежние расчёты возраста из логики убраны вместе с полем
    assert.equal(typeof L.playerAge, 'undefined', 'нет расчёта возраста');
    assert.equal(typeof L.isValidBirthDate, 'undefined', 'нет проверки даты рождения');
    assert.equal(typeof L.formatAge, 'undefined');
});




test('normalizeData: мусор на входе даёт демонстрационные данные', () => {
    [null, undefined, 42, 'текст', {}, { teams: [] }, { teams: {}, matches: [] }].forEach((value) => {
        const result = L.normalizeData(value);

        assert.equal(result.repaired, true);
        assert.equal(result.data.teams.length, 4);
    });
});
test('данные игрока: проверка формы и нормализация', () => {
    // Слишком длинная принадлежность не проходит (примерно 3–4 коротких предложения)
    const tooLong = L.validatePlayerInfo({ note: 'а'.repeat(L.CONFIG.maxPlayerNoteLength + 1) });

    assert.equal(tooLong.ok, false);
    assert.match(tooLong.error, /не больше 200 символов/);
    assert.equal(L.validatePlayerInfo({ birthDate: '2030-01-01' }).ok, true,
        'старое поле birthDate форму не ломает — оно просто не сохраняется');

    // Игровой номер: только целое от 0 до 99
    assert.equal(L.validatePlayerInfo({ number: '10' }).ok, true);
    assert.deepEqual(L.validatePlayerInfo({ number: ' 7 ' }).value.number, 7, 'пробелы не мешают');
    assert.equal(L.validatePlayerInfo({ number: '100' }).ok, false);
    assert.equal(L.validatePlayerInfo({ number: '10а' }).ok, false);
    assert.match(L.validatePlayerInfo({ number: '-1' }).error, /Игровой номер — целое число от 0 до 99/);
    assert.equal(L.validatePlayerInfo({ number: '' }).ok, true, 'пустой номер допустим');

    const ok = L.validatePlayerInfo({ number: '9', note: '  Школа №5  ' });

    assert.deepEqual(ok.value, { number: 9, note: 'Школа №5' });
    assert.equal(Object.prototype.hasOwnProperty.call(ok.value, 'birthDate'), false, 'даты рождения в данных нет');

    // Нормализация: остаются данные игроков, которые есть в заявке
    const result = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: ['Иванов А.', 'Петров П.'] }],
        matches: [],
        playerInfo: {
            '1|Иванов А.': { number: '№10', birthDate: '2011-04-18', note: 'школа' },
            '1|Петров П.': { number: 300 },
            '1|Ушедший У.': { note: 'клуб' },
            '1|Сидоров С.': { note: '' },
            '9|Иванов А.': 'мусор'
        }
    });

    assert.deepEqual(result.data.playerInfo, {
        '1|иванов а.': { note: 'школа', number: 10 }
    });
    assert.equal(result.repaired, true, 'отброшенные записи — исправление данных');
    assert.equal(result.data.version, L.CONFIG.dataVersion);

    // Длинную принадлежность нормализация подрезает до лимита
    const clipped = L.normalizePlayerInfo(
        { '1|иванов а.': { birthDate: '2011-04-18', note: 'б'.repeat(300) } },
        [{ id: 1, name: 'Спартак', players: ['Иванов А.'] }]
    );

    assert.equal(clipped.info['1|иванов а.'].note.length, L.CONFIG.maxPlayerNoteLength);
    assert.equal(clipped.repaired, true, 'старое поле birthDate тоже считается исправлением');

    // Данные без карты игроков загружаются без предупреждений
    assert.equal(L.normalizePlayerInfo(undefined, []).repaired, false);
    assert.equal(L.normalizePlayerInfo(null, []).repaired, false);
    assert.equal(L.normalizePlayerInfo([], []).repaired, true, 'не объект — исправление');
});

test('игровой номер: нормализация значений', () => {
    assert.equal(L.normalizePlayerNumber(10), 10);
    assert.equal(L.normalizePlayerNumber('10'), 10);
    assert.equal(L.normalizePlayerNumber(' 7 '), 7, 'пробелы по краям не мешают');
    assert.equal(L.normalizePlayerNumber('№10'), 10, 'запись с «№» тоже подходит');
    assert.equal(L.normalizePlayerNumber('#9'), 9);
    assert.equal(L.normalizePlayerNumber(0), 0, 'нулевой номер допустим');

    assert.equal(L.normalizePlayerNumber(''), '', 'пустая строка — номера нет');
    assert.equal(L.normalizePlayerNumber(null), '');
    assert.equal(L.normalizePlayerNumber(undefined), '');
    assert.equal(L.normalizePlayerNumber(100), '', 'больше 99 — не номер');
    assert.equal(L.normalizePlayerNumber(-1), '');
    assert.equal(L.normalizePlayerNumber('10а'), '');
    assert.equal(L.normalizePlayerNumber('1.5'), '');
    assert.equal(L.normalizePlayerNumber('01'), 1, 'нули впереди не сбивают');
});

test('номер игрока в заявке и его статистика по всем матчам', () => {
    const team = { id: 1, name: 'Спартак', players: ['Иванов А.', 'Петров П.'] };

    assert.equal(L.playerIndex(team, 'Петров П.'), 1);
    assert.equal(L.playerIndex(team, 'петров п.'), 1, 'регистр не важен');
    assert.equal(L.playerIndex(team, 'Ушедший У.'), -1);
    assert.equal(L.playerIndex(null, 'Иванов А.'), -1);
    assert.equal(L.playerIndex(team, ''), -1);

    const data = {
        teams: [team],
        matches: [
            { id: 1, events: [
                { team: 1, player: 'Иванов А.', type: 'goal' },
                { team: 1, player: 'иванов а.', type: 'goal' },
                { team: 1, player: 'Иванов А.', type: 'own-goal' },
                { team: 1, player: 'Иванов А.', type: 'yellow' },
                { team: 2, player: 'Иванов А.', type: 'goal' }
            ] },
            { id: 2, events: [{ team: 1, player: 'Петров П.', type: 'red' }] }
        ]
    };

    assert.deepEqual(L.playerStats(data, 1, 'Иванов А.'), { goals: 2, ownGoals: 1, yellow: 1, red: 0 });
    assert.deepEqual(L.playerStats(data, 1, 'Петров П.'), { goals: 0, ownGoals: 0, yellow: 0, red: 1 });
    assert.deepEqual(L.playerStats(data, 2, 'Кузнецов К.'), { goals: 0, ownGoals: 0, yellow: 0, red: 0 });
    assert.deepEqual(L.playerStats(null, 1, 'Иванов А.'), { goals: 0, ownGoals: 0, yellow: 0, red: 0 });
});



test('normalizeData: чинит дубликаты, битые id и «висячие» матчи', () => {
    const result = L.normalizeData({
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.', 'Иванов А.', '', null] },
            { id: 1, name: 'спартак', players: [] },
            { id: 'x', name: 'Зенит', players: 'не массив' },
            { name: 'Зенит', players: [] },
            { id: 5, name: '   ', players: [] }
        ],
        matches: [
            { id: 1, teamA: 1, teamB: 2, scoreA: 2, scoreB: 1, date: '2026-09-10', finished: true },
            { id: 1, teamA: 1, teamB: 2, scoreA: '1', scoreB: '1', date: '2026-09-11', finished: true },
            { id: 3, teamA: 1, teamB: 999, scoreA: 1, scoreB: 0, date: '2026-09-12', finished: true },
            { id: 4, teamA: 1, teamB: 1, scoreA: 1, scoreB: 0, date: '2026-09-13', finished: true },
            { id: 5, teamA: 1, teamB: 2, scoreA: 3, scoreB: null, date: null, finished: true }
        ]
    });

    assert.equal(result.repaired, true);
    assert.deepEqual(result.data.teams.map((team) => team.name), ['Спартак', 'Зенит']);
    assert.deepEqual(result.data.teams[0].players, ['Иванов А.'], 'дубликаты и пустые имена удалены');
    assert.deepEqual(result.data.teams.map((team) => team.id), [1, 2]);
    assert.equal(result.data.matches.length, 3, 'матчи без команд, с чужой командой и «сам с собой» удалены');
    assert.deepEqual(result.data.matches[1].scoreA, 1, 'строковый счёт приводится к числу');
    assert.equal(result.data.matches[1].finished, true);
    assert.equal(result.data.matches[1].date, '2026-09-11');

    // Матч с единственным счётом не теряется, а возвращается в статус «предстоящий»
    const partial = result.data.matches.filter((match) => match.scoreA === null && match.scoreB === null);
    assert.equal(partial.length, 1);
    assert.equal(partial[0].finished, false);
    assert.equal(L.getStats(result.data).finished, 2, 'в зачёт идут только матчи с полным счётом');
});

test('normalizeData: время матча сохраняется, «мусор» в нём считается исправлением', () => {
    const result = L.normalizeData({
        teams: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
        matches: [
            { id: 1, teamA: 1, teamB: 2, date: '2026-10-10', time: '9:5', finished: false },
            { id: 2, teamA: 1, teamB: 2, date: '2026-10-11', time: '19:30:00', finished: false },
            { id: 3, teamA: 1, teamB: 2, date: '2026-10-12', finished: false },
            { id: 4, teamA: 1, teamB: 2, date: '2026-10-13', time: 'вечером', finished: false }
        ]
    });

    assert.equal(result.data.matches[0].time, '09:05', 'время приводится к одному виду');
    assert.equal(result.data.matches[1].time, '19:30', 'значение поля времени в браузере');
    assert.equal(result.data.matches[2].time, '', 'времени нет — пусто');
    assert.equal(result.data.matches[3].time, '', 'непонятное время отбрасывается');
    assert.equal(result.repaired, true, 'непонятное время — это исправление данных');
    assert.equal(L.formatMatchWhen(result.data.matches[1], 'long'), '11 октября 2026, 19:30');
});

test('normalizeData: матч с единственным счётом становится предстоящим', () => {
    const result = L.normalizeData({
        teams: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
        matches: [{ id: 1, teamA: 1, teamB: 2, scoreA: 3, scoreB: null, date: '2026-09-10', finished: true }]
    });

    assert.equal(result.repaired, true);
    assert.equal(result.data.matches[0].scoreA, null);
    assert.equal(result.data.matches[0].finished, false);
});

test('loadFromStorage: первый запуск, битый JSON, отсутствие хранилища', () => {
    const empty = L.loadFromStorage(fakeStorage({}));
    assert.equal(empty.fresh, true);
    assert.equal(empty.repaired, false);

    const broken = L.loadFromStorage(fakeStorage({ [L.CONFIG.storageKey]: '{это не json' }));
    assert.equal(broken.repaired, true);
    assert.equal(broken.error, 'invalid-json');
    assert.equal(broken.data.teams.length, 4, 'приложение не падает, показываются демо-данные');

    const denied = L.loadFromStorage({
        getItem() { throw new Error('SecurityError'); },
        setItem() { throw new Error('SecurityError'); }
    });
    assert.equal(denied.error, 'storage-denied');
    assert.equal(denied.data.teams.length, 4);

    assert.equal(L.loadFromStorage(null).error, 'storage-unavailable');
});

test('loadFromStorage и saveToStorage: сохранение и чтение', () => {
    const storage = fakeStorage({});
    const data = L.createDefaultData();

    data.teams.push({ id: 5, name: 'Зенит', players: [] });

    assert.equal(L.saveToStorage(storage, data).ok, true);
    assert.equal(L.loadFromStorage(storage).data.teams.length, 5);

    const full = { getItem: () => null, setItem() { throw new Error('QuotaExceeded'); } };
    const failed = L.saveToStorage(full, data);

    assert.equal(failed.ok, false);
    assert.match(failed.error, /Не удалось сохранить/);
});

test('данные старой версии сайта загружаются без изменений', () => {
    // Ровно тот JSON, который писала прежняя версия в localStorage
    const legacy = {
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.', 'Петров П.', 'Сидоров С.'] },
            { id: 2, name: 'Локомотив', players: ['Кузнецов К.', 'Попов П.'] },
            { id: 3, name: 'Динамо', players: ['Смирнов Д.', 'Волков В.'] },
            { id: 4, name: 'ЦСКА', players: ['Михайлов М.', 'Новиков Н.'] }
        ],
        matches: [
            { id: 1, teamA: 1, teamB: 2, scoreA: 2, scoreB: 1, date: '2026-09-10', finished: true },
            { id: 2, teamA: 3, teamB: 4, scoreA: 1, scoreB: 1, date: '2026-09-11', finished: true },
            { id: 3, teamA: 1, teamB: 3, scoreA: null, scoreB: null, date: '2026-09-20', finished: false },
            { id: 4, teamA: 2, teamB: 4, scoreA: null, scoreB: null, date: '2026-09-21', finished: false }
        ]
    };

    const loaded = L.loadFromStorage(fakeStorage({ [L.CONFIG.storageKey]: JSON.stringify(legacy) }));

    assert.equal(loaded.repaired, false, 'перенос данных не требует исправлений');
    assert.deepEqual(loaded.data.teams, legacy.teams);

    // Все поля матчей сохраняются один в один, события (их раньше не было) — пустые
    assert.equal(loaded.data.matches.length, legacy.matches.length);
    loaded.data.matches.forEach((match, index) => {
        const source = legacy.matches[index];

        assert.deepEqual(
            {
                id: match.id, teamA: match.teamA, teamB: match.teamB,
                scoreA: match.scoreA, scoreB: match.scoreB, date: match.date, finished: match.finished
            },
            source
        );
        assert.deepEqual(match.events, [], 'у матчей старой версии нет голов и пасов');
    });

    assert.deepEqual(L.getStats(loaded.data), { teams: 4, matches: 4, players: 9, finished: 2, upcoming: 2, goals: 5 });
});

test('события матча: голы и карточки', () => {
    let events = [];

    events = L.addEvent(events, 2, 'Петров П.', 'goal');
    events = L.addEvent(events, 2, 'Петров П.', 'yellow');
    events = L.addEvent(events, 2, 'Сидоров С.', 'red');
    events = L.addEvent(events, 1, 'Иванов А.', 'goal');
    const twoGoals = L.addEvent(events, 1, 'Иванов А.', 'goal');

    assert.equal(twoGoals.length, 5);
    assert.equal(L.playerEventCount(twoGoals, 2, 'Петров П.', 'goal'), 1);
    assert.equal(L.playerEventCount(twoGoals, 2, 'Петров П.', 'yellow'), 1);
    assert.equal(L.playerEventCount(twoGoals, 2, 'Сидоров С.', 'red'), 1);
    assert.equal(L.playerEventCount(twoGoals, 1, 'Иванов А.', 'goal'), 2);
    assert.equal(L.playerEventCount(twoGoals, 1, 'иванов а.'), 2, 'без типа — все события игрока');
    assert.equal(L.playerEventCount(twoGoals, 9, 'Иванов А.', 'goal'), 0, 'чужая команда — ничего');
    assert.equal(L.playerEventCount(twoGoals, 2, 'Петров П.', 'red'), 0, 'другой тип события не считается');
    assert.equal(L.countTeamEvents(twoGoals, 1), 2);
    assert.equal(L.countTeamEvents(twoGoals, 2, 'yellow'), 1);
    assert.equal(L.countTeamEvents(twoGoals, 2, 'goal'), 1);

    // Некорректные записи не добавляются (голевых передач в новых данных нет)
    assert.equal(L.addEvent(twoGoals, 1, '', 'goal').length, 5);
    assert.equal(L.addEvent(twoGoals, 1, 'Иванов А.', 'карточка').length, 5);
    assert.equal(L.addEvent(twoGoals, 1, 'Иванов А.', 'assist').length, 5);
    assert.equal(L.addEvent(twoGoals, null, 'Иванов А.', 'goal').length, 5);

    // Убирается последняя запись игрока, исходный список не меняется
    const undone = L.removeLastEvent(twoGoals, 1, 'Иванов А.', 'goal');
    assert.equal(L.playerEventCount(undone, 1, 'Иванов А.', 'goal'), 1);
    assert.equal(L.playerEventCount(L.removeLastEvent(twoGoals, 2, 'Петров П.', 'yellow'), 2, 'Петров П.', 'yellow'), 0);
    assert.equal(twoGoals.length, 5, 'исходный список не мутируется');

    assert.equal(L.isEventType('goal'), true);
    assert.equal(L.isEventType('own-goal'), true);
    assert.equal(L.isEventType('yellow'), true);
    assert.equal(L.isEventType('red'), true);
    assert.equal(L.isEventType('assist'), false, 'голевые передачи больше не поддерживаются');
    assert.equal(L.isEventType('карточка'), false);
    assert.equal(L.eventLabel('goal'), 'Гол');
    assert.equal(L.eventLabel('own-goal'), 'Автогол');
    assert.equal(L.eventLabel('yellow'), 'Жёлтая карточка');
    assert.equal(L.eventLabel('red'), 'Красная карточка');

    // Автогол записывается так же, как гол, но это мяч в свои ворота
    const withOwnGoal = L.addEvent(twoGoals, 1, 'Иванов А.', 'own-goal');

    assert.equal(withOwnGoal.length, 6, 'автогол — обычная запись');
    assert.deepEqual(withOwnGoal[5], { team: 1, player: 'Иванов А.', type: 'own-goal' });
    assert.equal(L.playerEventCount(withOwnGoal, 1, 'Иванов А.', 'own-goal'), 1);
    assert.equal(L.playerEventCount(withOwnGoal, 1, 'Иванов А.', 'goal'), 2, 'голы и автоголы считаются отдельно');
    assert.equal(L.countTeamEvents(withOwnGoal, 1, 'own-goal'), 1);

    // «Мяч в сетке» — и гол, и автогол: подсказка «Записано голов» сверяется со счётом
    assert.equal(L.isGoalEvent('goal'), true);
    assert.equal(L.isGoalEvent('own-goal'), true);
    assert.equal(L.isGoalEvent('yellow'), false);
    assert.equal(L.countMatchGoals(twoGoals), 3, 'три обычных гола');
    assert.equal(L.countMatchGoals(withOwnGoal), 4, 'автогол тоже мяч');
    assert.equal(L.countMatchGoals(null), 0);
    assert.equal(L.countMatchGoals([{ team: 1, player: 'Иванов А.' }, null]), 0, 'мусор не считается');
});

test('sideEvents: автогол уходит на сторону соперника', () => {
    const match = { teamA: 1, teamB: 2 };
    const events = [
        { team: 1, player: 'Иванов А.', type: 'goal' },
        { team: 1, player: 'Петров П.', type: 'own-goal' },
        { team: 1, player: 'Сидоров С.', type: 'yellow' },
        { team: 2, player: 'Кузнецов К.', type: 'goal' },
        { team: 2, player: 'Попов П.', type: 'own-goal' },
        { team: 2, player: 'Попов П.', type: 'red' }
    ];

    // Соперник команды в матче: у чужой команды и у матча без соперника его нет
    assert.equal(L.opponentTeamId(match, 1), 2);
    assert.equal(L.opponentTeamId(match, 2), 1);
    assert.equal(L.opponentTeamId(match, 3), null);
    assert.equal(L.opponentTeamId(match, null), null);
    assert.equal(L.opponentTeamId(null, 1), null);

    // Сторона Спартака: свой гол и жёлтая плюс автогол игрока Локомотива —
    // мяч в свои ворота принёс гол именно Спартаку
    assert.deepEqual(L.sideEvents(events, 1, 2).map((event) => event.type + ':' + event.player), [
        'goal:Иванов А.',
        'yellow:Сидоров С.',
        'own-goal:Попов П.'
    ], 'автогол соперника стоит на стороне Спартака');
    assert.deepEqual(L.sideEvents(events, 2, 1).map((event) => event.type), ['own-goal', 'goal', 'red'],
        'автогол соперника стоит там, где его записали, — порядок записей матча сохраняется');
    assert.equal(L.playerEventCount(L.sideEvents(events, 1, 2), 1, 'Петров П.', 'own-goal'), 0,
        'свой автогол в свою сторону не попадает');

    // Мячей на стороне ровно столько, сколько в счёте команды
    const balls = (teamId, opponentId) => L.sideEvents(events, teamId, opponentId)
        .filter((event) => L.isGoalEvent(event.type)).length;

    assert.equal(balls(1, 2), 2, 'гол Иванова и автогол Локомотива');
    assert.equal(balls(2, 1), 2, 'гол Кузнецова и автогол Спартака');

    assert.deepEqual(L.sideEvents(null, 1, 2), []);
    assert.deepEqual(L.sideEvents(events, null, 1), [], 'без команды стороны нет');
    assert.deepEqual(L.sideEvents(events, 2, null).map((event) => event.type), ['goal', 'red'],
        'без соперника автоголы никому не отдаются');
});

test('normalizeMatchEvents: остаются только корректные события команд матча', () => {
    const match = { teamA: 1, teamB: 2 };
    const result = L.normalizeMatchEvents([
        { team: 1, player: 'Иванов А.', type: 'goal' },
        { team: 2, player: '  Кузнецов К.  ', type: 'yellow' },
        { team: 1, player: 'Петров П.', type: 'red' },
        { team: 2, player: 'Волков В.', type: 'own-goal' },
        { team: 3, player: 'Чужой', type: 'goal' },
        { team: 1, player: '', type: 'goal' },
        { team: 1, player: 'Голевой Г.', type: 'assist' },
        'мусор'
    ], match);

    assert.equal(result.repaired, true);
    assert.deepEqual(result.events, [
        { team: 1, player: 'Иванов А.', type: 'goal' },
        { team: 2, player: 'Кузнецов К.', type: 'yellow' },
        { team: 1, player: 'Петров П.', type: 'red' },
        { team: 2, player: 'Волков В.', type: 'own-goal' }
    ], 'автогол — корректное событие, оно не считается исправлением данных');

    assert.deepEqual(L.normalizeMatchEvents(undefined, match), { events: [], repaired: false });
    assert.deepEqual(L.normalizeMatchEvents('нет', match), { events: [], repaired: true });
});

test('matchSquad: состав плюс игроки с записями, которых уже нет в заявке', () => {
    const team = { id: 1, players: ['Иванов А.', 'Петров П.'] };
    const events = [
        { team: 1, player: 'Петров П.', type: 'goal' },
        { team: 1, player: 'Ушедший У.', type: 'goal' },
        { team: 2, player: 'Волков В.', type: 'goal' }
    ];

    assert.deepEqual(L.matchSquad(team, events, 1), ['Иванов А.', 'Петров П.', 'Ушедший У.']);
    assert.deepEqual(L.matchSquad({ id: 2, players: [] }, events, 2), ['Волков В.'], 'в заявке пусто — видны записи');
    assert.deepEqual(L.matchSquad(null, events, 2), ['Волков В.'], 'команды нет — остаются только записи');
});

test('переименование игрока переносит его записи на новое имя', () => {
    const events = [
        { team: 1, player: 'Иванов А.', type: 'goal' },
        { team: 2, player: 'Иванов А.', type: 'yellow' }
    ];
    const renamed = L.renamePlayerEvents(events, 1, 'Иванов А.', 'Иванов-старший');

    assert.deepEqual(renamed, [
        { team: 1, player: 'Иванов-старший', type: 'goal' },
        { team: 2, player: 'Иванов А.', type: 'yellow' }
    ]);
    assert.equal(events[0].player, 'Иванов А.', 'исходный список не мутируется');
});

test('порядок матчей в админке: сначала прошедшие, затем предстоящие', () => {
    const matches = [
        { id: 1, teamA: 1, teamB: 2, scoreA: null, scoreB: null, date: '2026-09-25', finished: false },
        { id: 2, teamA: 1, teamB: 2, scoreA: 1, scoreB: 0, date: '2026-09-10', finished: true },
        { id: 3, teamA: 1, teamB: 2, scoreA: null, scoreB: null, date: '2026-09-20', finished: false },
        { id: 4, teamA: 1, teamB: 2, scoreA: 0, scoreB: 3, date: '2026-09-15', finished: true }
    ];

    const groups = L.groupMatchesForAdmin(matches);

    assert.deepEqual(groups.finished.map((match) => match.id), [4, 2], 'прошедшие — от новых к старым');
    assert.deepEqual(groups.upcoming.map((match) => match.id), [3, 1], 'предстоящие — от ближних к дальним');
    assert.deepEqual(groups.all.map((match) => match.id), [4, 2, 3, 1]);
});

test('normalizeData: события матчей сохраняются, «мусор» отбрасывается', () => {
    const result = L.normalizeData({
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.'] },
            { id: 2, name: 'Зенит', players: [] }
        ],
        matches: [{
            id: 1, teamA: 1, teamB: 2, scoreA: 1, scoreB: 0, date: '2026-09-10', finished: true,
            events: [
                { team: 1, player: 'Иванов А.', type: 'goal' },
                { team: 5, player: 'Чужой', type: 'goal' }
            ]
        }]
    });

    assert.equal(result.repaired, true, 'событие чужой команды — это исправление данных');
    assert.deepEqual(result.data.matches[0].events, [{ team: 1, player: 'Иванов А.', type: 'goal' }]);
    assert.equal(result.data.version, L.CONFIG.dataVersion, 'в данных отмечена новая версия формата');
});

test('normalizeData: судья матча сохраняется, лишние пробелы убираются', () => {
    const result = L.normalizeData({
        teams: [
            { id: 1, name: 'Спартак', players: [] },
            { id: 2, name: 'Зенит', players: [] }
        ],
        matches: [
            { id: 1, teamA: 1, teamB: 2, date: '2026-09-10', referee: '  Иванов  Иван  Иванович ' },
            { id: 2, teamA: 2, teamB: 1, date: '2026-09-17' },
            { id: 3, teamA: 1, teamB: 2, date: '2026-09-24', referee: 'Петров Пётр Петрович' }
        ]
    });

    assert.equal(result.data.matches[0].referee, 'Иванов Иван Иванович', 'лишние пробелы убраны');
    assert.equal(result.data.matches[1].referee, '', 'судья не указан — пустая строка');
    assert.equal(result.data.matches[2].referee, 'Петров Пётр Петрович', 'ФИО судьи не теряется при загрузке');
});

test('ручной пропуск: администратор назначает игроку число матчей, они идут подряд', () => {
    const data = L.normalizeData({
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.', 'Петров П.'] },
            { id: 2, name: 'Зенит', players: ['Сидоров С.'] },
            { id: 3, name: 'Динамо', players: ['Кузнецов К.'] }
        ],
        matches: [
            { id: 1, teamA: 1, teamB: 2, date: '2026-09-10', scoreA: 1, scoreB: 0 },
            { id: 2, teamA: 2, teamB: 3, date: '2026-09-17' },
            { id: 3, teamA: 1, teamB: 3, date: '2026-09-24' },
            { id: 4, teamA: 1, teamB: 2, date: '2026-10-01' },
            { id: 5, teamA: 2, teamB: 1, date: '2026-10-08' }
        ]
    }).data;

    assert.deepEqual(data.manualSuspensions, {}, 'по умолчанию ручных пропусков нет');

    L.setManualSuspension(data, 1, 'Иванов А.', { matches: 2, reason: 'решение лиги' });

    assert.deepEqual(L.getManualSuspension(data, 1, 'Иванов А').matches, 2);
    assert.equal(L.getManualSuspension(data, 1, 'Иванов А').reason, 'решение лиги');
    assert.equal(L.hasManualSuspension(data, 1, 'Иванов А'), true);
    assert.equal(L.hasManualSuspension(data, 1, 'Петров П.'), false, 'другим игрокам пропуск не достаётся');

    // Матч 1 уже сыгран: пропуск начинается со следующего матча команды (3), затем 4
    const bans = L.computeSuspensions(data).bans;

    assert.deepEqual(Object.keys(bans), ['3', '4']);
    assert.equal(bans['3'][0].reason, 'manual');
    assert.equal(bans['3'][0].reasonNote, 'решение лиги');
    assert.equal(bans['3'][0].manualRest, 1, 'после первого матча останется один');
    assert.equal(bans['4'][0].manualRest, 0);

    // Выбор «с какого матча» переносит пропуск на нужные матчи команды
    L.setManualSuspension(data, 1, 'Иванов А.', { matches: 1, from: 4 });

    assert.deepEqual(Object.keys(L.computeSuspensions(data).bans), ['4']);
    assert.deepEqual(L.manualBanMatches(data, 1, 4, 2).map((match) => match.id), [4, 5]);

    // Снятие пропуска возвращает игрока в состав
    L.removeManualSuspension(data, 1, 'Иванов А.');

    assert.deepEqual(data.manualSuspensions, {});
    assert.deepEqual(L.computeSuspensions(data).bans, {});
});

test('ручной пропуск: складывается с карточками, удалённый игрок не попадает в список', () => {
    const data = L.normalizeData({
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.'] },
            { id: 2, name: 'Зенит', players: ['Сидоров С.'] }
        ],
        matches: [
            {
                id: 1, teamA: 1, teamB: 2, date: '2026-09-10', scoreA: 2, scoreB: 0,
                events: [{ team: 1, player: 'Иванов А.', type: 'red' }]
            },
            { id: 2, teamA: 1, teamB: 2, date: '2026-09-17' },
            { id: 3, teamA: 2, teamB: 1, date: '2026-09-24' }
        ]
    }).data;

    L.setManualSuspension(data, 1, 'Иванов А.', { matches: 1, from: 3 });

    const bans = L.computeSuspensions(data).bans;

    // Красная карточка и ручной пропуск дают записи на два разных матча
    assert.deepEqual(Object.keys(bans), ['2', '3']);
    assert.equal(bans['2'][0].reason, 'red');
    assert.equal(bans['3'][0].reason, 'manual');

    // Пропуск «с этого матча» без выбора начинается с ближайшего: оба пропуска
    // приходятся на один матч, и у зрителя видно обе причины
    L.setManualSuspension(data, 1, 'Иванов А.', { matches: 1 });

    const same = L.computeSuspensions(data).bans['2'];

    assert.deepEqual(same.map((entry) => entry.reason), ['red', 'manual']);

    const combined = L.matchSuspensions(data, 2);
    assert.equal(combined.length, 1, 'игрок в общем списке матча указан один раз');
    assert.equal(combined[0].reason, 'manual', 'ручной пропуск можно снять в админке');
    assert.equal(combined[0].manualRest, 0);
    assert.deepEqual(combined[0].reasons.map((entry) => entry.reason), ['red', 'manual']);

    // Удалённый из заявки игрок пропускать не может: запись живёт, но в список не попадает
    data.teams[0].players = [];
    assert.deepEqual(L.manualSuspensions(data), []);

    // Переименование игрока переносит пропуск на новое имя
    data.teams[0].players = ['Иванов А.', 'Иванов Алексей'];
    L.renameManualSuspension(data, 1, 'Иванов А.', 'Иванов Алексей');

    assert.equal(L.hasManualSuspension(data, 1, 'Иванов А.'), false);
    assert.equal(L.hasManualSuspension(data, 1, 'Иванов Алексей'), true);

    // Удаление команды снимает пропуски всех её игроков
    L.removeTeamManualSuspensions(data, 1);
    assert.deepEqual(data.manualSuspensions, {});
});

test('ручной пропуск: проверка формы и нормализация записей', () => {
    assert.equal(L.validateManualSuspension({ teamId: '', player: 'Иванов А.', matches: 1 }).ok, false);
    assert.match(L.validateManualSuspension({ teamId: 1, player: '', matches: 1 }).error, /Выберите игрока/);
    assert.match(L.validateManualSuspension({ teamId: 1, player: 'Иванов А.', matches: 0 }).error,
        /от 1 до 10/);
    assert.match(L.validateManualSuspension({ teamId: 1, player: 'Иванов А.', matches: 11 }).error,
        /от 1 до 10/);
    assert.match(L.validateManualSuspension({
        teamId: 1, player: 'Иванов А.', matches: 1, reason: 'я'.repeat(L.CONFIG.maxManualBanReasonLength + 1)
    }).error, /не длиннее/);

    const ok = L.validateManualSuspension({ teamId: '1', player: ' Иванов А. ', matches: '2', reason: ' лига ' });

    assert.equal(ok.ok, true);
    assert.deepEqual(ok.value, { teamId: 1, player: 'Иванов А.', matches: 2, reason: 'лига', from: '' });

    // Записи чужих игроков, нулевые и битые значения отбрасываются при загрузке
    const result = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: ['Иванов А.'] }],
        matches: [],
        manualSuspensions: {
            '1|иванов а.': { matches: 2, reason: 'лига', from: '' },
            '1|петров п.': { matches: 1 },
            '1|иванов а.2': { matches: 0 },
            '2|иванов а.': { matches: 1 }
        }
    });

    assert.deepEqual(Object.keys(result.data.manualSuspensions), ['1|иванов а.']);
    assert.equal(result.repaired, true, 'мусор в ручных пропусках считается исправлением');
    assert.equal(L.normalizeData({ teams: [{ id: 1, name: 'A', players: [] }], matches: [] }).repaired, false,
        'отсутствие карты ручных пропусков — не исправление');
});

test('лучшие бомбардиры: сортировка по голам, при равенстве — по имени', () => {
    const data = {
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.', 'Петров П.'] },
            { id: 2, name: 'Динамо', players: ['Сидоров С.'] }
        ],
        matches: [
            {
                id: 1, teamA: 1, teamB: 2, scoreA: 3, scoreB: 1, date: '2026-09-10', finished: true,
                events: [
                    { team: 1, player: 'Иванов А.', type: 'goal' },
                    { team: 1, player: 'Иванов А.', type: 'goal' },
                    { team: 1, player: 'Петров П.', type: 'yellow' },
                    { team: 2, player: 'Сидоров С.', type: 'goal' }
                ]
            },
            {
                id: 2, teamA: 2, teamB: 1, scoreA: 2, scoreB: 1, date: '2026-09-17', finished: true,
                events: [
                    { team: 1, player: 'Петров П.', type: 'goal' },
                    { team: 1, player: 'Иванов А.', type: 'red' }
                ]
            }
        ]
    };

    const rows = L.computePlayerStats(data);

    // Сначала по голам, при равенстве — по имени: карточки на порядок не влияют
    assert.deepEqual(rows.map((row) => row.player), ['Иванов А.', 'Петров П.', 'Сидоров С.']);
    assert.deepEqual(
        rows.map((row) => ({ goals: row.goals, yellow: row.yellow, red: row.red, team: row.teamName })),
        [
            { goals: 2, yellow: 0, red: 1, team: 'Спартак' },
            { goals: 1, yellow: 1, red: 0, team: 'Спартак' },
            { goals: 1, yellow: 0, red: 0, team: 'Динамо' }
        ]
    );
    assert.deepEqual(rows.map((row) => row.place), [1, 2, 3]);
});

test('лучшие бомбардиры: только забивавшие, равные голы — по имени', () => {
    const data = {
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.', 'Петров П.', 'Сидоров С.'] },
            { id: 2, name: 'Динамо', players: [] }
        ],
        matches: [{
            id: 1, teamA: 1, teamB: 2, scoreA: 2, scoreB: 0, date: '2026-09-10', finished: true,
            events: [
                { team: 1, player: 'Петров П.', type: 'goal' },
                { team: 1, player: 'Иванов А.', type: 'goal' },
                { team: 1, player: 'Иванов А.', type: 'yellow' },
                { team: 1, player: 'Сидоров С.', type: 'yellow' }
            ]
        }]
    };

    const rows = L.computePlayerStats(data);

    // Один гол у обоих: порядок решает имя, карточка у Иванова его не опускает
    assert.deepEqual(rows.map((row) => row.player), ['Иванов А.', 'Петров П.']);
    assert.equal(rows.some((row) => row.player === 'Сидоров С.'), false, 'игрок только с карточкой не бомбардир');

    // В строке бомбардира есть игровой номер ('' — номер не задан)
    assert.deepEqual(rows.map((row) => row.number), ['', '']);

    data.playerInfo = { '1|иванов а.': { number: 17, note: '' } };

    assert.equal(L.computePlayerStats(data)[0].number, 17, 'номер берётся из данных игрока');

    // Нумерация идёт подряд — без пропусков из-за отброшенных записей
    assert.deepEqual(rows.map((row) => row.place), [1, 2]);
});

test('лучшие бомбардиры: пустые данные и записи игроков без заявки', () => {
    assert.deepEqual(L.computePlayerStats(null), []);
    assert.deepEqual(L.computePlayerStats({ teams: [], matches: [] }), []);

    // Игрок отмечен в матче, но из состава его убрали: запись остаётся, команда известна
    const rows = L.computePlayerStats({
        teams: [{ id: 1, name: 'Спартак', players: [] }],
        matches: [{
            id: 1, teamA: 1, teamB: 2, scoreA: 1, scoreB: 0, date: '2026-09-10', finished: true,
            events: [
                { team: 1, player: 'Ушедший У.', type: 'goal' },
                { team: 9, player: 'Чужой Ч.', type: 'goal' },
                { team: 1, player: 'Ушедший У.', type: 'карточка' }
            ]
        }]
    });

    assert.equal(rows.length, 2, 'неизвестный тип события не считается');
    assert.deepEqual(rows[0], {
        teamId: 1, teamName: 'Спартак', player: 'Ушедший У.', number: '',
        goals: 1, ownGoals: 0, yellow: 0, red: 0, place: 1
    });
    assert.equal(rows[1].teamName, 'Неизвестная команда');
});

test('лучшие бомбардиры: автоголы идут отдельной колонкой и не превращаются в голы', () => {
    const data = {
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.', 'Петров П.', 'Сидоров С.'] },
            { id: 2, name: 'Динамо', players: ['Кузнецов К.'] }
        ],
        matches: [
            {
                id: 1, teamA: 1, teamB: 2, scoreA: 3, scoreB: 1, date: '2026-09-10', finished: true,
                events: [
                    { team: 1, player: 'Иванов А.', type: 'goal' },
                    { team: 1, player: 'Петров П.', type: 'own-goal' },
                    { team: 2, player: 'Кузнецов К.', type: 'goal' }
                ]
            },
            {
                id: 2, teamA: 2, teamB: 1, scoreA: 1, scoreB: 1, date: '2026-09-17', finished: true,
                events: [
                    { team: 1, player: 'Петров П.', type: 'own-goal' },
                    { team: 1, player: 'Сидоров С.', type: 'own-goal' },
                    { team: 1, player: 'Иванов А.', type: 'yellow' }
                ]
            }
        ]
    };

    const rows = L.computePlayerStats(data);

    assert.deepEqual(
        rows.map((row) => [row.player, row.goals, row.ownGoals]),
        [
            ['Иванов А.', 1, 0],
            ['Кузнецов К.', 1, 0],
            ['Петров П.', 0, 2],
            ['Сидоров С.', 0, 1]
        ],
        'порядок по голам, автоголы отдельным числом'
    );
    assert.deepEqual(rows.map((row) => row.place), [1, 2, 3, 4]);

    // Игрок с одними автоголами всё равно в таблице: иначе колонку «Автоголы»
    // было бы видно только у тех, кто заодно забивал и в чужие ворота
    assert.equal(rows.some((row) => row.player === 'Петров П.' && row.goals === 0), true);

    // Автоголы — обычный числовой столбец: сортируются «от большего»
    assert.equal(L.defaultSortDirection('ownGoals'), 'desc');
    assert.deepEqual(
        L.sortRows(rows, { key: 'ownGoals' }).map((row) => row.player),
        ['Петров П.', 'Сидоров С.', 'Кузнецов К.', 'Иванов А.'],
        'при равенстве порядок решают команда и имя'
    );

    // Карточка Иванова на его голы не влияет, а автогол Петрова не идёт в голы
    assert.equal(rows[0].player, 'Иванов А.');
    assert.deepEqual([rows[0].goals, rows[0].yellow], [1, 1]);
});

test('нормализация: пустой турнир — допустимое состояние, а не «битые данные»', () => {
    // Именно такая ситуация была в реальном репозитории: администратор удалил все команды.
    // Раньше приложение подменяло пустой список демонстрационными командами.
    const result = L.normalizeData({
        version: 2,
        revision: 5,
        updatedAt: '2026-09-15T10:08:34.710Z',
        teams: [],
        matches: []
    });

    assert.equal(result.data.teams.length, 0);
    assert.equal(result.data.matches.length, 0);
    assert.equal(result.data.revision, 5, 'версия документа сохраняется');
    assert.equal(result.data.updatedAt, '2026-09-15T10:08:34.710Z');
    assert.equal(result.repaired, false, 'это не повреждение данных');

    // Приложение работает с пустым турниром без ошибок
    assert.deepEqual(L.getStats(result.data), {
        teams: 0, matches: 0, players: 0, finished: 0, upcoming: 0, goals: 0
    });
    assert.deepEqual(L.computeStandings(result.data.teams, result.data.matches), []);

    // А настоящие повреждения по-прежнему заменяются демонстрационными данными
    assert.equal(L.normalizeData({ teams: 'нет', matches: [] }).data.teams.length, 4);
});

test('serializeData и parseImport: экспорт, импорт и проверка формата', () => {
    const data = L.createDefaultData();
    const text = L.serializeData(data);
    const parsed = JSON.parse(text);

    assert.equal(parsed.version, L.CONFIG.dataVersion);
    assert.equal(parsed.teams.length, 4);
    assert.ok(typeof parsed.exportedAt === 'string');

    const imported = L.parseImport(text);
    assert.equal(imported.ok, true);
    assert.deepEqual(imported.data.teams.length, 4);
    assert.equal(imported.repaired, false);

    assert.equal(L.parseImport('{не json').error, 'Файл не является корректным JSON');
    assert.equal(L.parseImport('{"foo":1}').error, 'В файле нет списков команд и матчей');
    assert.equal(L.parseImport('[]').ok, false);

    const withRepair = L.parseImport(JSON.stringify({
        teams: [{ id: 1, name: 'A' }, { id: 1, name: 'A' }],
        matches: []
    }));
    assert.equal(withRepair.ok, true);
    assert.equal(withRepair.repaired, true, 'импорт сообщает, что данные были исправлены');
});

test('фотографии команды: добавление, лимит, удаление и повтор', () => {
    const data = L.createDefaultData();
    const first = 'assets/photos/team-photo-a-1a2b3c.jpg';

    assert.deepEqual(L.getTeamImages(data, 1), [], 'фотографий ещё нет');
    assert.equal(L.teamImagesLeft(data, 1), L.CONFIG.maxTeamImages);

    assert.deepEqual(L.addTeamImage(data, 1, first), { ok: true });
    assert.deepEqual(L.getTeamImages(data, 1), [first]);
    assert.equal(L.teamImagesLeft(data, 1), L.CONFIG.maxTeamImages - 1);

    // Повтор и мусор не принимаются
    assert.match(L.addTeamImage(data, 1, first).error, /уже есть/);
    assert.match(L.addTeamImage(data, 1, 'http://чужой-сайт/x.jpg').error, /Некорректный/);

    // Лимит: больше CONFIG.maxTeamImages фотографий не добавить
    for (let i = 2; i <= L.CONFIG.maxTeamImages; i += 1) {
        assert.deepEqual(L.addTeamImage(data, 1, 'assets/photos/team-photo-' + i + '-abcdef.jpg'), { ok: true });
    }

    assert.equal(L.getTeamImages(data, 1).length, L.CONFIG.maxTeamImages);
    assert.equal(L.teamImagesLeft(data, 1), 0);
    assert.match(L.addTeamImage(data, 1, 'assets/photos/team-photo-x-999999.jpg').error, /уже 6/);

    // У другой команды свой список фотографий
    assert.deepEqual(L.getTeamImages(data, 2), []);

    // Удаление одной фотографии и всех сразу
    L.removeTeamImage(data, 1, first);
    assert.equal(L.getTeamImages(data, 1).length, L.CONFIG.maxTeamImages - 1);
    assert.equal(L.getTeamImages(data, 1).includes(first), false);

    L.removeTeamImages(data, 1);
    assert.deepEqual(L.getTeamImages(data, 1), []);
});

test('фотографии команды: нормализация отбрасывает мусор, повторы и лишнее', () => {
    const extra = [];

    for (let i = 1; i <= L.CONFIG.maxTeamImages + 2; i += 1) {
        extra.push('assets/photos/team-photo-' + i + '-abcdef.jpg');
    }

    const result = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: [] }],
        matches: [],
        teamImages: {
            '1': [
                'assets/photos/team-photo-a-111111.jpg',
                'assets/photos/team-photo-a-111111.jpg',
                '../evil.jpg',
                'assets/photos/team-photo-b-222222.jpg'
            ].concat(extra),
            '9': ['assets/photos/team-photo-c-333333.jpg'],
            '2': 'не список'
        }
    });

    assert.deepEqual(result.data.teamImages['1'].slice(0, 2),
        ['assets/photos/team-photo-a-111111.jpg', 'assets/photos/team-photo-b-222222.jpg']);
    assert.equal(result.data.teamImages['1'].length, L.CONFIG.maxTeamImages, 'лишние фотографии отброшены');
    assert.equal('9' in result.data.teamImages, false, 'фотографии удалённой команды отброшены');
    assert.equal(result.repaired, true, 'отброшенное — исправление данных');
    assert.equal(result.data.version, L.CONFIG.dataVersion);

    // Данные без карты фотографий загружаются без предупреждений
    assert.equal(L.normalizeTeamImages(undefined, []).repaired, false);
    assert.equal(L.normalizeTeamImages(null, []).repaired, false);
    assert.equal(L.normalizeTeamImages({}, []).repaired, false);
    assert.equal(L.normalizeTeamImages([], []).repaired, true, 'не объект — исправление');

    // Экспорт/импорт переносит фотографии на другое устройство
    const exported = L.serializeData(L.createDefaultData());

    assert.ok(exported.includes('teamImages'), 'карта фотографий есть в экспорте');
});


test('все игроки турнира: команда, имя и статистика', () => {
    const data = L.createDefaultData();

    data.matches[0].events = [
        { team: 1, player: 'Иванов А.', type: 'goal' },
        { team: 1, player: 'Иванов А.', type: 'yellow' },
        { team: 2, player: 'Попов П.', type: 'red' },
        { team: 2, player: 'Попов П.', type: 'own-goal' }
    ];
    data.playerInfo = { '1|иванов а.': { number: 8, note: '' } };

    const rows = L.computeAllPlayers(data);

    assert.equal(rows.length, 9, 'все игроки из заявок всех команд');
    assert.deepEqual(rows[0], {
        teamId: 1,
        teamName: 'Спартак',
        index: 0,
        player: 'Иванов А.',
        number: 8,
        goals: 1,
        ownGoals: 0,
        yellow: 1,
        red: 0
    });
    assert.equal(rows[1].player, 'Петров П.');
    assert.deepEqual([rows[1].goals, rows[1].ownGoals, rows[1].yellow, rows[1].red], [0, 0, 0, 0],
        'игроки без событий тоже в списке');
    assert.equal(rows[1].number, '', 'без номера — пустая строка');
    assert.equal(Object.prototype.hasOwnProperty.call(rows[1], 'birthDate'), false, 'даты рождения в строке нет');

    const popov = rows.find((row) => row.player === 'Попов П.');

    assert.deepEqual([popov.teamName, popov.goals, popov.ownGoals, popov.red], ['Локомотив', 0, 1, 1]);

    // Пустые данные не ломают список
    assert.deepEqual(L.computeAllPlayers(null), []);
    assert.deepEqual(L.computeAllPlayers({ teams: [] }), []);
});

/* ------------------------------------------------------------------ */
/* Дисциплина: жёлтые карточки превращаются в красную                   */
/* ------------------------------------------------------------------ */

/** Жёлтая карточка игрока (для краткости в тестах дисциплины). */
const yellow = (team, player) => ({ team: team, player: player, type: 'yellow' });

/** Красная карточка игрока. */
const red = (team, player) => ({ team: team, player: player, type: 'red' });

/** Четыре матча: 1 и 2 — прошедшие, 3 и 4 — предстоящие. */
function disciplineMatches(eventsOf) {
    const events = eventsOf || {};

    return [
        { id: 1, teamA: 1, teamB: 2, scoreA: 1, scoreB: 0, date: '2026-09-01', finished: true, events: events[1] || [] },
        { id: 2, teamA: 2, teamB: 1, scoreA: 0, scoreB: 0, date: '2026-09-08', finished: true, events: events[2] || [] },
        { id: 3, teamA: 1, teamB: 3, scoreA: null, scoreB: null, date: '2026-09-15', finished: false, events: events[3] || [] },
        { id: 4, teamA: 2, teamB: 3, scoreA: null, scoreB: null, date: '2026-09-22', finished: false, events: events[4] || [] }
    ];
}

/** Данные турнира для проверки дисквалификаций. */
function disciplineData(options) {
    const opts = options || {};

    return {
        teams: [
            { id: 1, name: 'Спартак', players: ['Иванов А.', 'Петров П.'] },
            { id: 2, name: 'Динамо', players: ['Сидоров С.'] },
            { id: 3, name: 'ЦСКА', players: ['Новиков Н.'] }
        ],
        matches: disciplineMatches(opts.events),
        playerInfo: opts.playerInfo || {},
        settings: opts.settings || { yellowLimit: 4, yellowPeriodDays: 0 }
    };
}

test('дисциплина: лимит жёлтых карточек превращается в красную и пропуск следующего матча команды', () => {
    // Иванов А. набрал три жёлтые в первом матче и четвёртую — во втором
    const data = disciplineData({
        events: {
            1: [yellow(1, 'Иванов А.'), yellow(1, 'Иванов А.'), yellow(1, 'Иванов А.')],
            2: [yellow(1, 'Иванов А.')]
        },
        playerInfo: { '1|иванов а.': { number: 10, note: '' } }
    });

    const result = L.computeSuspensions(data);

    assert.equal(result.settings.yellowLimit, 4, 'правила попали в результат');
    assert.deepEqual(Object.keys(result.bans), ['3'], 'дисквалификация только на ближайший матч Спартака');

    const ban = result.bans['3'][0];

    assert.equal(ban.player, 'Иванов А.');
    assert.equal(ban.teamName, 'Спартак');
    assert.equal(ban.number, 10, 'игровой номер берётся из карточки игрока');
    assert.equal(ban.reason, 'yellow');
    assert.equal(ban.reasonText, '4-я жёлтая карточка');
    assert.equal(ban.yellows, 4);
    assert.equal(ban.sourceMatchId, 2, 'карточка получена во втором матче');
    assert.equal(ban.matchId, 3, 'пропускает третий матч');
    assert.equal(ban.date, '2026-09-08');

    // Матч Динамо и ЦСКА дисквалификация не затрагивает
    assert.equal(result.bans['4'], undefined);

    assert.deepEqual(L.matchSuspensions(data, 3).map((entry) => entry.player), ['Иванов А.']);
    assert.deepEqual(L.matchSuspensions(data, 1), [], 'прошедший матч без дисквалификаций');
    assert.deepEqual(L.matchSuspensions(data, null), []);
});

test('дисциплина: пропущенный матч снимает запрет, а счёт жёлтых начинается заново', () => {
    // Четвёртая жёлтая во втором матче → пропуск третьего: игрок дисквалификацию отбыл
    const served = disciplineData({
        events: {
            1: [yellow(1, 'Иванов А.'), yellow(1, 'Иванов А.'), yellow(1, 'Иванов А.')],
            2: [yellow(1, 'Иванов А.')],
            3: [yellow(1, 'Петров П.')]
        }
    });

    assert.deepEqual(Object.keys(L.computeSuspensions(served).bans), ['3'],
        'после отбытого матча новых дисквалификаций нет');

    // Лимит 2: две жёлтые в первом матче → пропуск второго, ещё две во втором → пропуск третьего
    const twice = disciplineData({
        events: {
            1: [yellow(1, 'Иванов А.'), yellow(1, 'Иванов А.')],
            2: [yellow(1, 'Иванов А.'), yellow(1, 'Иванов А.'), yellow(1, 'Петров П.')]
        },
        settings: { yellowLimit: 2, yellowPeriodDays: 0 }
    });

    const result = L.computeSuspensions(twice);

    assert.deepEqual(Object.keys(result.bans), ['2', '3'], 'каждое достижение лимита — новая дисквалификация');
    assert.equal(result.bans['2'][0].reasonText, '2-я жёлтая карточка');
    assert.deepEqual(result.bans['3'].map((entry) => entry.player), ['Иванов А.']);
});

test('дисциплина: прямая красная карточка — пропуск следующего матча; последний матч ничего не даёт', () => {
    const data = disciplineData({
        events: {
            1: [red(2, 'Сидоров С.')],
            4: [red(3, 'Новиков Н.')]
        }
    });

    const result = L.computeSuspensions(data);

    // Сидоров С. (Динамо) пропускает матч 2 — ближайший матч своей команды
    assert.deepEqual(Object.keys(result.bans), ['2']);
    assert.equal(result.bans['2'][0].reason, 'red');
    assert.equal(result.bans['2'][0].reasonText, 'красная карточка');
    assert.equal(result.bans['2'][0].yellows, 0);

    // Матч 4 — последний у ЦСКА: пропускать нечего, дисквалификация не создаётся
    assert.equal(result.bans['4'], undefined);
    assert.deepEqual(L.computeSuspensions({ teams: data.teams, matches: [data.matches[0]] }).bans, {},
        'у команды больше нет матчей — дисквалификацию отбывать не в чем');

    // Игрока убрали из заявки: его карточки в истории остались, но пропускать некому
    const withoutPlayer = disciplineData({ events: { 1: [red(2, 'Сидоров С.')] } });

    withoutPlayer.teams[1].players = ['Другой Игрок'];

    assert.deepEqual(L.computeSuspensions(withoutPlayer).bans, {});
});

test('дисциплина: красная карточка снимается после сыгранного следующего матча', () => {
    // Матч 2 — следующий у Спартака и уже сыгран: карточка отбыта,
    // на матч 3 и 4 дисквалификация не переносится.
    const data = disciplineData({ events: { 1: [red(1, 'Иванов А.')] } });
    const bans = L.computeSuspensions(data).bans;

    assert.deepEqual(Object.keys(bans), ['2']);
    assert.deepEqual(bans['2'].map((entry) => entry.reason), ['red']);
    assert.deepEqual(L.matchSuspensions(data, 3), [], 'следующий матч команды свободен');
    assert.deepEqual(L.matchSuspensions(data, 4), []);
});

test('дисциплина: ручной пропуск отбывается сыгранным матчем и не переносится дальше', () => {
    // Красная карточка в матче 1 → пропуск матча 2 (он уже сыгран).
    // Ручной пропуск назначен 2 сентября, то есть на тот же матч 2: это дубль,
    // и после сыгранного матча он не должен «съезжать» на матч 3.
    const data = disciplineData({ events: { 1: [red(1, 'Иванов А.')] } });

    L.setManualSuspension(data, 1, 'Иванов А.', {
        matches: 1,
        reason: 'дубль карточки',
        createdAt: '2026-09-02T10:00:00.000Z'
    });

    const bans = L.computeSuspensions(data).bans;

    assert.deepEqual(Object.keys(bans), ['2'], 'дисквалификация только на сыгранный матч 2');
    assert.deepEqual(bans['2'].map((entry) => entry.reason), ['red']);
    assert.deepEqual(L.matchSuspensions(data, 3), [], 'на следующий матч пропуск не переносится');
    assert.deepEqual(L.manualBanMatches(data, 1, '', 1, '2026-09-02'), [],
        'в подсказке админки сыгранный матч не показывается');
});

test('дисциплина: ручной пропуск на два матча считает сыгранный первым', () => {
    // Пропуск назначен 2 сентября на два матча: 2 (уже сыгран) и 3.
    // В списке остаётся только предстоящий матч 3.
    const data = disciplineData({});

    L.setManualSuspension(data, 1, 'Иванов А.', {
        matches: 2,
        reason: 'решение лиги',
        createdAt: '2026-09-02T10:00:00.000Z'
    });

    const bans = L.computeSuspensions(data).bans;

    assert.deepEqual(Object.keys(bans), ['3']);
    assert.equal(bans['3'][0].manualRest, 0);
    assert.deepEqual(L.manualBanMatches(data, 1, '', 2, '2026-09-02').map((match) => match.id), [3]);
});

test('дисциплина: выбранный вручную сыгранный матч тоже отбывает пропуск', () => {
    const data = disciplineData({});

    L.setManualSuspension(data, 1, 'Иванов А.', {
        matches: 1,
        from: 2,
        createdAt: '2026-09-02T10:00:00.000Z'
    });

    assert.deepEqual(L.computeSuspensions(data).bans, {}, 'матч 2 сыгран — пропуск отбыт');
});

test('дисциплина: период действия жёлтых карточек (0 — весь турнир)', () => {
    const events = {
        1: [yellow(1, 'Иванов А.'), yellow(1, 'Иванов А.'), yellow(1, 'Иванов А.')],
        2: [yellow(1, 'Иванов А.')]
    };
    // Матчи разнесены во времени: первый — 1 января, второй — 1 марта
    const spread = disciplineData({ events: events });

    spread.matches[0].date = '2026-01-01';
    spread.matches[1].date = '2026-03-01';
    spread.matches[2].date = '2026-03-08';
    spread.matches[3].date = '2026-03-15';

    const month = L.deepCopy(spread);

    month.settings = { yellowLimit: 4, yellowPeriodDays: 30 };

    assert.deepEqual(Object.keys(L.computeSuspensions(month).bans), [],
        'жёлтые старше периода не считаются — до лимита дело не дошло');
    assert.deepEqual(Object.keys(L.computeSuspensions(spread).bans), ['3'],
        'за весь турнир четвёртая жёлтая даёт красную');

    // Период 59 дней: все четыре карточки ещё в периоде
    const border = L.deepCopy(spread);

    border.settings = { yellowLimit: 4, yellowPeriodDays: 59 };

    assert.deepEqual(Object.keys(L.computeSuspensions(border).bans), ['3'], '59 дней — карточки действуют');
});

test('дисциплина: настройки читаются, проверяются и нормализуются', () => {
    assert.deepEqual(L.getDisciplineSettings({}), { yellowLimit: 4, yellowPeriodDays: 0 }, 'значения по умолчанию');
    assert.deepEqual(L.getDisciplineSettings({ settings: { yellowLimit: 5, yellowPeriodDays: 90 } }),
        { yellowLimit: 5, yellowPeriodDays: 90 });
    assert.deepEqual(L.normalizeDisciplineSettings({ yellowLimit: 100, yellowPeriodDays: -3 }),
        { yellowLimit: 4, yellowPeriodDays: 0 }, 'невозможные значения заменяются разумными');
    assert.deepEqual(L.normalizeDisciplineSettings({ yellowLimit: '3' }), { yellowLimit: 3, yellowPeriodDays: 0 });

    assert.equal(L.validateDisciplineSettings({ yellowLimit: '', yellowPeriodDays: '0' }).ok, false);
    assert.equal(L.validateDisciplineSettings({ yellowLimit: '0', yellowPeriodDays: '0' }).ok, false);
    assert.equal(L.validateDisciplineSettings({ yellowLimit: '13', yellowPeriodDays: '0' }).ok, false);
    assert.equal(L.validateDisciplineSettings({ yellowLimit: '4', yellowPeriodDays: '-1' }).ok, false);
    assert.equal(L.validateDisciplineSettings({ yellowLimit: '4', yellowPeriodDays: '4000' }).ok, false);
    assert.deepEqual(L.validateDisciplineSettings({ yellowLimit: '4', yellowPeriodDays: '30' }),
        { ok: true, value: { yellowLimit: 4, yellowPeriodDays: 30 } });
    assert.match(L.validateDisciplineSettings({ yellowLimit: 'x', yellowPeriodDays: '0' }).error, /от 1 до 12/);

    // Правило словами
    assert.equal(L.disciplinePeriodText({ yellowPeriodDays: 0 }), 'за весь турнир');
    assert.equal(L.disciplinePeriodText({ yellowPeriodDays: 1 }), 'за 1 день');
    assert.equal(L.disciplinePeriodText({ yellowPeriodDays: 30 }), 'за 30 дней');
    assert.match(L.disciplineRuleText({ yellowLimit: 3, yellowPeriodDays: 90 }), /^3-я жёлтая карточка за 90 дней/);

    // Запись настроек в данные
    const data = { teams: [], matches: [] };

    L.setDisciplineSettings(data, { yellowLimit: '5', yellowPeriodDays: '14' });
    assert.deepEqual(data.settings, { yellowLimit: 5, yellowPeriodDays: 14, theme: 'classic' },
        'оформление сайта при сохранении правил не теряется');

    // Нормализация: «битые» значения исправляются, отсутствие блока — не поломка
    const repaired = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: [] }],
        matches: [],
        settings: { yellowLimit: 99, yellowPeriodDays: -5 }
    });

    assert.deepEqual(repaired.data.settings, { yellowLimit: 4, yellowPeriodDays: 0, theme: 'classic' });
    assert.equal(repaired.repaired, true, 'неверные настройки помечаются как исправленные');

    const withoutSettings = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: [] }],
        matches: []
    });

    assert.deepEqual(withoutSettings.data.settings, { yellowLimit: 4, yellowPeriodDays: 0, theme: 'classic' },
        'в старых данных блок настроек появляется со значениями по умолчанию');
    assert.equal(withoutSettings.repaired, false, 'отсутствие блока настроек — не поломка данных');

    // Настройки попадают в экспорт данных
    const exported = JSON.parse(L.serializeData({
        teams: [], matches: [], settings: { yellowLimit: 2, yellowPeriodDays: 7 }
    }));

    assert.deepEqual(exported.settings, { yellowLimit: 2, yellowPeriodDays: 7, theme: 'classic' });
});

test('оформление сайта: второй стиль читается, включается и не теряется', () => {
    // 1. По умолчанию — обычный вид, даже если блока настроек нет вовсе
    assert.equal(L.getTheme({}), 'classic');
    assert.equal(L.getTheme({ settings: {} }), 'classic');
    assert.equal(L.normalizeTheme(''), 'classic');
    assert.equal(L.normalizeTheme(undefined), 'classic');
    assert.equal(L.normalizeTheme('Афиша'), 'classic', 'значение, которого нет в списке, не применяется');

    // 2. Выбранный стиль читается из данных (регистр не важен)
    assert.equal(L.getTheme({ settings: { theme: 'afisha' } }), 'afisha');
    assert.equal(L.normalizeTheme('AFISHA'), 'afisha');

    // 3. Названия для интерфейса
    assert.equal(L.themeLabel('afisha'), 'Афиша матча');
    assert.equal(L.themeLabel('classic'), 'Классическое');
    assert.deepEqual(L.themeList().map((item) => item.id), ['classic', 'afisha']);
    assert.deepEqual(L.themeList().map((item) => item.label), ['Классическое', 'Афиша матча']);

    // 4. Сохранение одного раздела настроек не стирает другой
    const data = { settings: { yellowLimit: 3, yellowPeriodDays: 30, theme: 'classic' } };

    L.setTheme(data, 'afisha');
    assert.deepEqual(data.settings, { yellowLimit: 3, yellowPeriodDays: 30, theme: 'afisha' });

    L.setDisciplineSettings(data, { yellowLimit: 5, yellowPeriodDays: 0 });
    assert.deepEqual(data.settings, { yellowLimit: 5, yellowPeriodDays: 0, theme: 'afisha' },
        'правила дисциплины и оформление живут рядом');

    // 5. Новые данные сразу получают оформление по умолчанию
    assert.equal(L.createDefaultData().settings.theme, 'classic');

    // 6. Неизвестное оформление в файле данных — это поломка: заменяем обычным видом
    const broken = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: [] }],
        matches: [],
        settings: { theme: 'ночная афиша' }
    });

    assert.equal(broken.data.settings.theme, 'classic');
    assert.equal(broken.repaired, true, 'неизвестное оформление помечается как исправленное');

    // Выбранное оформление — не поломка: данные остаются как есть
    const chosen = L.normalizeData({
        teams: [{ id: 1, name: 'Спартак', players: [] }],
        matches: [],
        settings: { theme: 'afisha' }
    });

    assert.equal(chosen.data.settings.theme, 'afisha');
    assert.equal(chosen.repaired, false, 'включённый стиль «Афиша» — нормальное состояние');
});


test('сортировка строк: текст и числа; пустые значения — в конце', () => {
    const rows = [
        { player: 'Иванов А.', teamName: 'Спартак', goals: 2, yellow: 0 },
        { player: 'Петров П.', teamName: 'Спартак', goals: 0, yellow: 1 },
        { player: 'Кузнецов К.', teamName: 'Локомотив', goals: 5, yellow: 0 }
    ];

    assert.deepEqual(L.sortRows(rows, { key: 'player', dir: 'asc' }).map((row) => row.player),
        ['Иванов А.', 'Кузнецов К.', 'Петров П.'], 'по имени — по алфавиту');
    assert.deepEqual(L.sortRows(rows, { key: 'player', dir: 'desc' }).map((row) => row.player),
        ['Петров П.', 'Кузнецов К.', 'Иванов А.'], 'по имени в обратном порядке');
    assert.deepEqual(L.sortRows(rows, { key: 'goals', dir: 'desc' }).map((row) => row.goals), [5, 2, 0], 'по голам');
    assert.deepEqual(L.sortRows(rows, { key: 'goals', dir: 'asc' }).map((row) => row.goals), [0, 2, 5]);
    assert.deepEqual(L.sortRows(rows, { key: 'yellow', dir: 'desc' }).map((row) => row.yellow), [1, 0, 0],
        'по карточкам');

    // Пустые значения (например, игровой номер не задан) всегда в конце списка
    const withNumbers = rows.map((row, index) => Object.assign({ number: ['', 9, 5][index] }, row));

    assert.deepEqual(L.sortRows(withNumbers, { key: 'number', dir: 'asc', type: 'number' }).map((row) => row.number),
        [5, 9, ''], 'пустое значение — в конце');
    assert.deepEqual(L.sortRows(withNumbers, { key: 'number', dir: 'desc', type: 'number' }).map((row) => row.number),
        [9, 5, ''], 'без номера — в конце при любом направлении');

    // При равенстве значения порядок определяют команда и имя
    assert.deepEqual(L.sortRows(rows, { key: 'goals', dir: 'asc' }).map((row) => row.player),
        ['Петров П.', 'Иванов А.', 'Кузнецов К.']);

    // Без ключа порядок не меняется, исходный список не портится
    const original = rows.map((row) => row.player);

    assert.deepEqual(L.sortRows(rows, {}).map((row) => row.player), original);
    assert.deepEqual(L.sortRows(rows, { key: 'goals', dir: 'desc' }), rows.slice().sort((a, b) => b.goals - a.goals));
    assert.deepEqual(rows.map((row) => row.player), original, 'исходный массив не изменяется');
    assert.deepEqual(L.sortRows(null, { key: 'goals' }), []);

    // Направление по умолчанию: числа — от большего, текст — по возрастанию
    assert.equal(L.defaultSortDirection('goals'), 'desc');
    assert.equal(L.defaultSortDirection('yellow'), 'desc');
    assert.equal(L.defaultSortDirection('player'), 'asc');
    assert.equal(L.defaultSortDirection('teamName'), 'asc');
    assert.equal(L.defaultSortDirection('birthDate'), 'asc', 'неизвестный ключ считается текстом');
});

