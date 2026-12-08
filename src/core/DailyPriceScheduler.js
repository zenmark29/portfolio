import Portfolio from './Portfolio.js';

export const getNextDailyRun = (now) => {
    const nextRun = new Date(now);
    nextRun.setHours(5, 0, 0, 0);

    if (nextRun <= now) {
        nextRun.setDate(nextRun.getDate() + 1);
    }

    return nextRun;
};

export const updateAllDailyPrices = async (dbManager, marketData, logger) => {
    const portfolios = dbManager.db
        .prepare('SELECT id FROM portfolios ORDER BY id ASC')
        .all();

    for (const { id } of portfolios) {
        try {
            const portfolio = new Portfolio(id, dbManager, marketData);
            portfolio.loadInvestments();
            await portfolio.updateDailyPrices();
        } catch (error) {
            logger.error(`Scheduled daily price update failed for portfolio ${id}: ${error.message}`);
        }
    }
};

export const scheduleDailyPriceUpdate = (
    task,
    logger,
    {
        now: getNow,
        setTimeout: setTimeoutFn,
        clearTimeout: clearTimeoutFn
    } = {
        now: () => new Date(),
        setTimeout,
        clearTimeout
    }
) => {
    let timer;
    let stopped = false;

    const scheduleNextRun = () => {
        const currentTime = getNow();
        const nextRun = getNextDailyRun(currentTime);

        timer = setTimeoutFn(async () => {
            try {
                logger.info('Starting scheduled daily price update.');
                await task();
            } catch (error) {
                logger.error(`Scheduled daily price update failed: ${error.message}`);
            } finally {
                if (!stopped) {
                    scheduleNextRun();
                }
            }
        }, nextRun.getTime() - currentTime.getTime());
    };

    scheduleNextRun();

    return () => {
        stopped = true;
        clearTimeoutFn(timer);
    };
};
