import test, { mock } from 'node:test';
import assert from 'node:assert';
import DatabaseManager from '../core/DatabaseManager.js';
import Investment from '../core/Investment.js';
import {
    getNextDailyRun,
    scheduleDailyPriceUpdate,
    updateAllDailyPrices
} from '../core/DailyPriceScheduler.js';
import Portfolio from '../core/Portfolio.js';
import MarketData from '../core/MarketData.js';

test('getNextDailyRun schedules the next local 5am, including after 5am', () => {
    const beforeFive = new Date(2026, 4, 6, 4, 59, 59);
    const afterFive = new Date(2026, 4, 6, 5, 0, 0);

    assert.strictEqual(getNextDailyRun(beforeFive).getTime(), new Date(2026, 4, 6, 5).getTime());
    assert.strictEqual(getNextDailyRun(afterFive).getTime(), new Date(2026, 4, 7, 5).getTime());
});

test('scheduleDailyPriceUpdate runs the task and schedules the following day', async () => {
    let currentTime = new Date(2026, 4, 6, 4);
    const timers = [];
    const clearTimeoutFn = mock.fn();
    const logger = { info: mock.fn(), error: mock.fn() };
    const task = mock.fn(async () => {
        currentTime = new Date(2026, 4, 6, 5);
    });
    const stop = scheduleDailyPriceUpdate(task, logger, {
        now: () => currentTime,
        setTimeout: (callback, delay) => {
            const timer = { callback, delay };
            timers.push(timer);
            return timer;
        },
        clearTimeout: clearTimeoutFn
    });

    assert.strictEqual(timers[0].delay, 60 * 60 * 1000);
    await timers[0].callback();

    assert.strictEqual(task.mock.callCount(), 1);
    assert.strictEqual(logger.info.mock.callCount(), 1);
    assert.strictEqual(timers[1].delay, 24 * 60 * 60 * 1000);

    stop();
    assert.strictEqual(clearTimeoutFn.mock.callCount(), 1);
});

test('scheduleDailyPriceUpdate logs task errors and does not reschedule after stop', async () => {
    let scheduledCallback;
    const logger = { info: mock.fn(), error: mock.fn() };
    const task = mock.fn(async () => {
        throw new Error('update failed');
    });
    const stop = scheduleDailyPriceUpdate(task, logger, {
        now: () => new Date(2026, 4, 6, 4),
        setTimeout: callback => {
            scheduledCallback = callback;
            return 1;
        },
        clearTimeout: mock.fn()
    });

    stop();
    await scheduledCallback();

    assert.strictEqual(logger.error.mock.callCount(), 1);
    assert.match(logger.error.mock.calls[0].arguments[0], /update failed/);
});

test('scheduleDailyPriceUpdate uses the local system clock and timers by default', () => {
    const logger = { info: mock.fn(), error: mock.fn() };
    const stop = scheduleDailyPriceUpdate(mock.fn(), logger);

    stop();

    assert.strictEqual(logger.info.mock.callCount(), 0);
    assert.strictEqual(logger.error.mock.callCount(), 0);
});

test('updateAllDailyPrices updates each portfolio and continues after an individual failure', async (t) => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.db.prepare("INSERT INTO portfolios (name) VALUES ('Second Portfolio')").run();
    const marketData = { getEODPrice: mock.fn(async () => 100) };
    const logger = { error: mock.fn() };
    const loadInvestments = t.mock.method(Portfolio.prototype, 'loadInvestments', function () {
        if (this.portfolioId === 1) {
            throw new Error('unable to load portfolio');
        }
        this.setInvestments([new Investment('AAPL', 1, 1)]);
    });

    await updateAllDailyPrices(dbManager, marketData, logger);

    assert.strictEqual(loadInvestments.mock.callCount(), 2);
    assert.strictEqual(logger.error.mock.callCount(), 1);
    assert.match(logger.error.mock.calls[0].arguments[0], /portfolio 1: unable to load portfolio/);
    assert.strictEqual(marketData.getEODPrice.mock.callCount(), 1);
    dbManager.db.close();
});

test('updateAllDailyPrices handles an empty portfolio list', async () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.db.prepare('DELETE FROM portfolios').run();
    const logger = { error: mock.fn() };

    await updateAllDailyPrices(dbManager, { getEODPrice: mock.fn() }, logger);

    assert.strictEqual(logger.error.mock.callCount(), 0);
    dbManager.db.close();
});

test('getPreviousBusinessDay formats the previous date in local timezones', () => {
    const originalTimezone = process.env.TZ;
    process.env.TZ = 'Asia/Kolkata';

    try {
        const wednesdayMorning = new Date('2026-05-06T00:00:00+05:30');
        assert.strictEqual(MarketData.getPreviousBusinessDay(wednesdayMorning), '2026-05-05');
    } finally {
        if (originalTimezone === undefined) {
            delete process.env.TZ;
        } else {
            process.env.TZ = originalTimezone;
        }
    }
});
