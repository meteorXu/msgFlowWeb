import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QuoteSourceUnavailableError,
  __resetQuoteSourceCircuitForTests,
  fetchOneMinuteBars,
  parseEastmoneyRows,
  parseSinaKlineRows,
  parseTencentDailyRows,
  parseTencentMinuteRows,
  toEastmoneySecid,
} from '@/lib/paper-market';

function response(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  } as Response;
}

async function withMockFetch(
  mock: (url: string) => Promise<Response>,
  run: () => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    mock(String(input))) as typeof fetch;
  __resetQuoteSourceCircuitForTests();
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    __resetQuoteSourceCircuitForTests();
  }
}

test('verified EastMoney, Tencent and Sina payload shapes parse', () => {
  const eastmoney = parseEastmoneyRows({
    data: {
      klines: ['2026-12-02 09:35,10,10.2,10.3,9.9,1000,10200'],
    },
  });
  assert.deepEqual(eastmoney, [{
    time: '2026-12-02 09:35',
    open: 10,
    close: 10.2,
    high: 10.3,
    low: 9.9,
    volume: 1000,
  }]);

  const minute = parseTencentMinuteRows({
    data: {
      sh600519: {
        m1: [['202612020931', '10', '10.2', '10.3', '9.9', '1000']],
      },
    },
  });
  assert.equal(minute[0]?.time, '2026-12-02 09:31');
  assert.equal(minute[0]?.close, 10.2);
  assert.equal(minute[0]?.ohlcComplete, true);

  const daily = parseTencentDailyRows({
    data: {
      sh600519: {
        day: [['2026-12-02', '10', '10.2', '10.3', '9.9', '1000']],
      },
    },
  });
  assert.deepEqual(daily, [{
    time: '2026-12-02',
    open: 10,
    close: 10.2,
    high: 10.3,
    low: 9.9,
    volume: 1000,
  }]);

  const sina = parseSinaKlineRows([
    {
      day: '2026-12-02 09:35:00',
      open: '10',
      high: '10.3',
      low: '9.9',
      close: '10.2',
      volume: '1000',
    },
  ]);
  assert.equal(sina[0]?.time, '2026-12-02 09:35');
  assert.equal(sina[0]?.high, 10.3);
});

test('Tencent is the primary one-minute source and reports provenance', async () => {
  let tencentUrl = '';
  await withMockFetch(async (url) => {
    if (url.includes('ifzq.gtimg.cn')) {
      tencentUrl = url;
      return response({
        data: {
          sh600519: {
            m1: [['202612020931', '10', '10.2', '10.3', '9.9', '1000']],
          },
        },
      });
    }
    throw new Error('unexpected URL ' + url);
  }, async () => {
    const bars = await fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02');
    assert.equal(bars.length, 1);
    assert.equal(bars[0]?.time, '2026-12-02 09:31');
    assert.equal(bars[0]?.quoteSource, 'tencent');
    assert.equal(bars[0]?.barIntervalMinutes, 1);
  });
  assert.match(tencentUrl, /param=sh600519,m1,,800/);
});

test('valid empty Tencent response continues to Sina', async () => {
  let sinaUrl = '';
  await withMockFetch(async (url) => {
    if (url.includes('ifzq.gtimg.cn')) {
      return response({ data: { sh600519: { m1: [] } } });
    }
    if (url.includes('quotes.sina.cn')) {
      sinaUrl = url;
      return response([{
        day: '2026-12-02 09:31:00',
        open: '10',
        high: '10.3',
        low: '9.9',
        close: '10.2',
        volume: '1000',
      }]);
    }
    throw new Error('unexpected URL ' + url);
  }, async () => {
    const bars = await fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02');
    assert.equal(bars.length, 1);
    assert.equal(bars[0]?.close, 10.2);
    assert.equal(bars[0]?.quoteSource, 'sina');
    assert.equal(bars[0]?.barIntervalMinutes, 1);
  });
  assert.match(sinaUrl, /scale=1/);
});

test('EastMoney remains the final one-minute fallback with klt=1', async () => {
  let eastmoneyUrl = '';
  await withMockFetch(async (url) => {
    if (url.includes('ifzq.gtimg.cn')) throw new Error('provider offline');
    if (url.includes('quotes.sina.cn')) return response([]);
    if (url.includes('push2his.eastmoney.com')) {
      eastmoneyUrl = url;
      return response({
        data: {
          klines: ['2026-12-02 09:31,10,10.2,10.3,9.9,1000,10200'],
        },
      });
    }
    throw new Error('unexpected URL ' + url);
  }, async () => {
    const bars = await fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02');
    assert.equal(bars.length, 1);
    assert.equal(bars[0]?.quoteSource, 'eastmoney');
    assert.equal(bars[0]?.barIntervalMinutes, 1);
  });
  assert.match(eastmoneyUrl, /klt=1/);
});

test('North Exchange codes use EastMoney market 0 and Tencent bj prefix', async () => {
  assert.equal(toEastmoneySecid('920001'), '0.920001');
  let tencentUrl = '';
  await withMockFetch(async (url) => {
    if (url.includes('ifzq.gtimg.cn')) {
      tencentUrl = url;
      return response({ data: { bj920001: { m1: [] } } });
    }
    if (url.includes('quotes.sina.cn')) return response([]);
    if (url.includes('push2his.eastmoney.com')) throw new Error('provider offline');
    throw new Error('unexpected URL ' + url);
  }, async () => {
    await assert.rejects(
      fetchOneMinuteBars('920001', '2026-12-02', '2026-12-02'),
      QuoteSourceUnavailableError,
    );
  });
  assert.match(tencentUrl, /bj920001/);
});

test('all unavailable providers raise an explicit quote source error', async () => {
  await withMockFetch(async () => {
    throw new Error('network down');
  }, async () => {
    await assert.rejects(
      fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02'),
      (error: unknown) =>
        error instanceof QuoteSourceUnavailableError && error.source === 'all',
    );
  });
});

test('provider failure opens a circuit for subsequent calls', async () => {
  let calls = 0;
  await withMockFetch(async () => {
    calls += 1;
    throw new Error('network down');
  }, async () => {
    await assert.rejects(fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02'));
    assert.equal(calls, 3);
    // A second lookup inside the same circuit window must not touch any
    // provider. Resetting the circuit between calls would hide a regression.
    await assert.rejects(fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02'));
    assert.equal(calls, 3);
  });
});
