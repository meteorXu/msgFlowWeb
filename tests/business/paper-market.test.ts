import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import {
  QuoteSourceUnavailableError,
  __resetQuoteSourceCircuitForTests,
  fetchDailyBars,
  fetchOneMinuteBars,
  parseEastmoneyRows,
  parseHithinkDailyRows,
  parseSinaKlineRows,
  parseTencentDailyRows,
  parseTencentMinuteRows,
  toEastmoneySecid,
} from '@/lib/paper-market';
import { fullRebuildHasPriorFills, persistChannel } from '@/lib/paper-desk';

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

test('Tencent partial history falls through to Sina when the requested start date is uncovered', async () => {
  let sinaUrl = '';
  await withMockFetch(async (url) => {
    if (url.includes('ifzq.gtimg.cn')) {
      // Tencent's ~800-bar retention currently begins on 2026-12-18. This is
      // non-empty but cannot price a 2026-12-15 signal.
      return response({
        data: {
          sh600519: {
            m1: [
              ['202612181344', '10', '10.2', '10.3', '9.9', '1000'],
              ['202612231500', '10', '10.2', '10.3', '9.9', '1000'],
            ],
          },
        },
      });
    }
    if (url.includes('quotes.sina.cn')) {
      sinaUrl = url;
      return response([{
        day: '2026-12-15 09:31:00',
        open: '10',
        high: '10.3',
        low: '9.9',
        close: '10.2',
        volume: '1000',
      }]);
    }
    throw new Error('unexpected URL ' + url);
  }, async () => {
    const bars = await fetchOneMinuteBars('600519', '2026-12-15', '2026-12-15');
    assert.equal(bars.length, 1);
    assert.equal(bars[0]?.time, '2026-12-15 09:31');
    assert.equal(bars[0]?.quoteSource, 'sina');
  });
  assert.match(sinaUrl, /scale=1/);
  assert.match(sinaUrl, /datalen=1970/);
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

test('one transient provider-wide failure does not open the circuit', async () => {
  let calls = 0;
  let healthy = false;
  await withMockFetch(async (url) => {
    calls += 1;
    if (healthy && url.includes('ifzq.gtimg.cn')) {
      return response({
        data: {
          sh600519: {
            m1: [['202612020931', '10', '10.2', '10.3', '9.9', '1000']],
          },
        },
      });
    }
    throw new Error('network down');
  }, async () => {
    await assert.rejects(fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02'));
    assert.equal(calls, 3);
    // A short hiccup is not enough to disable the provider for the rest of a
    // long replay. The next symbol must try the primary source again.
    healthy = true;
    const bars = await fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02');
    assert.equal(bars[0]?.quoteSource, 'tencent');
    assert.equal(calls, 4);
  });
});

test('consecutive provider-wide failures open a short circuit and recover through one half-open probe', async () => {
  let calls = 0;
  let healthy = false;
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  try {
    await withMockFetch(async (url) => {
      calls += 1;
      if (healthy && url.includes('ifzq.gtimg.cn')) {
        return response({
          data: {
            sh600519: {
              m1: [['202612020931', '10', '10.2', '10.3', '9.9', '1000']],
            },
          },
        });
      }
      throw new Error('network down');
    }, async () => {
      await assert.rejects(fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02'));
      assert.equal(calls, 3);
      // The second consecutive failure opens the 15s circuit.
      await assert.rejects(fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02'));
      assert.equal(calls, 6);
      // Inside the cooldown no provider is contacted.
      await assert.rejects(fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02'));
      assert.equal(calls, 6);

      healthy = true;
      mock.timers.tick(15_000);
      // Cooldown expired: exactly one provider gets the half-open probe, and
      // a valid response closes the circuit again.
      const recovered = await fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02');
      assert.equal(recovered[0]?.quoteSource, 'tencent');
      assert.equal(calls, 7);
      const normal = await fetchOneMinuteBars('600519', '2026-12-02', '2026-12-02');
      assert.equal(normal[0]?.quoteSource, 'tencent');
      assert.equal(calls, 8);
    });
  } finally {
    mock.timers.reset();
  }
});

test('a provider whose response misses the requested start date is still healthy', async () => {
  let calls = 0;
  await withMockFetch(async (url) => {
    calls += 1;
    if (url.includes('ifzq.gtimg.cn')) {
      return response({
        data: {
          sh600519: {
            m1: [
              ['202612181344', '10', '10.2', '10.3', '9.9', '1000'],
              ['202612231500', '10', '10.2', '10.3', '9.9', '1000'],
            ],
          },
        },
      });
    }
    if (url.includes('quotes.sina.cn')) {
      return response([{
        day: '2026-12-15 09:31:00',
        open: '10',
        high: '10.3',
        low: '9.9',
        close: '10.2',
        volume: '1000',
      }]);
    }
    throw new Error('unexpected URL ' + url);
  }, async () => {
    for (let index = 0; index < 4; index += 1) {
      const bars = await fetchOneMinuteBars('600519', '2026-12-15', '2026-12-15');
      assert.equal(bars[0]?.quoteSource, 'sina');
    }
  });
  // Four lookups prove Tencent was never circuit-blocked by a coverage gap:
  // Tencent + Sina were each contacted on every lookup.
  assert.equal(calls, 8);
});

test('a same-day Tencent window beginning after the open falls through to Sina', async () => {
  let sinaUrl = '';
  await withMockFetch(async (url) => {
    if (url.includes('ifzq.gtimg.cn')) {
      // ~800 bars on 2026-12-24 begin at 2026-12-21 13:44, too late to price
      // a 10:51 signal on 2026-12-21 even though the date itself matches.
      return response({
        data: {
          sz000721: {
            m1: [
              ['202612211344', '10', '10.2', '10.3', '9.9', '1000'],
              ['202612241500', '10', '10.2', '10.3', '9.9', '1000'],
            ],
          },
        },
      });
    }
    if (url.includes('quotes.sina.cn')) {
      sinaUrl = url;
      return response([
        {
          day: '2026-12-21 09:31:00',
          open: '10',
          high: '10.3',
          low: '9.9',
          close: '10.2',
          volume: '1000',
        },
        {
          day: '2026-12-21 10:51:00',
          open: '10.2',
          high: '10.5',
          low: '10.1',
          close: '10.4',
          volume: '1200',
        },
      ]);
    }
    throw new Error('unexpected URL ' + url);
  }, async () => {
    const bars = await fetchOneMinuteBars('000721', '2026-12-21', '2026-12-24');
    assert.equal(bars[0]?.quoteSource, 'sina');
    assert.equal(bars[0]?.time, '2026-12-21 09:31');
  });
  assert.match(sinaUrl, /sz000721/);
});
test('official Tonghuashun daily rows parse the Shanghai calendar day and unadjusted OHLC', () => {
  // date_ms is a UTC midnight of the Shanghai calendar day (2026-12-02).
  const rows = parseHithinkDailyRows({
    item: [
      {
        date_ms: Date.UTC(2026, 11, 2),
        open_price: 10,
        high_price: 10.3,
        low_price: 9.9,
        close_price: 10.2,
        volume: 1200,
        turnover: 12000,
      },
    ],
  });
  assert.deepEqual(rows, [{
    time: '2026-12-02',
    open: 10,
    close: 10.2,
    high: 10.3,
    low: 9.9,
    volume: 1200,
  }]);
});

function fakeHithinkEnvelope(item: unknown[]): Response {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => ({ code: 0, message: 'success', data: { item } }),
  } as Response;
}

test('the official daily K is used ahead of the scraped providers when the key is set', async () => {
  const previous = process.env.HITHINK_FINANCE_API_KEY;
  process.env.HITHINK_FINANCE_API_KEY = 'test-key';
  let hitHithink = false;
  try {
    await withMockFetch(async (url) => {
      if (url.includes('fuyao.aicubes.cn/api/a-share/prices/historical')) {
        hitHithink = true;
        return fakeHithinkEnvelope([
          {
            date_ms: Date.UTC(2026, 11, 2),
            open_price: 10,
            high_price: 10.3,
            low_price: 9.9,
            close_price: 10.2,
            volume: 1200,
          },
        ]);
      }
      throw new Error('scraped provider must not be used: ' + url);
    }, async () => {
      const bars = await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
      assert.equal(bars.length, 1);
      assert.equal(bars[0]?.close, 10.2);
      assert.equal(bars[0]?.time, '2026-12-02');
    });
    assert.equal(hitHithink, true);
  } finally {
    if (previous === undefined) delete process.env.HITHINK_FINANCE_API_KEY;
    else process.env.HITHINK_FINANCE_API_KEY = previous;
  }
});

test('a per-symbol Hithink business error does not open the provider circuit', async () => {
  const previous = process.env.HITHINK_FINANCE_API_KEY;
  process.env.HITHINK_FINANCE_API_KEY = 'test-key';
  let hithinkCalls = 0;
  try {
    await withMockFetch(async (url) => {
      if (url.includes('fuyao.aicubes.cn/api/a-share/prices/historical')) {
        hithinkCalls += 1;
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ code: 1002, message: 'symbol not found', data: null }),
        } as Response;
      }
      if (url.includes('push2his.eastmoney.com')) {
        return response({
          data: { klines: ['2026-12-02,10,10.2,10.3,9.9,1000,10200'] },
        });
      }
      throw new Error('unexpected URL ' + url);
    }, async () => {
      const first = await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
      assert.equal(first.length, 1);
      assert.equal(first[0]?.close, 10.2);
      const second = await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
      assert.equal(second.length, 1);
    });
    // The second lookup must actually try Hithink again; a circuit opened by a
    // per-symbol 1002 would leave this at 1 instead of 2.
    assert.equal(hithinkCalls, 2);
  } finally {
    if (previous === undefined) delete process.env.HITHINK_FINANCE_API_KEY;
    else process.env.HITHINK_FINANCE_API_KEY = previous;
  }
});

test('a malformed Hithink payload does not open the provider circuit', async () => {
  const previous = process.env.HITHINK_FINANCE_API_KEY;
  process.env.HITHINK_FINANCE_API_KEY = 'test-key';
  let hithinkCalls = 0;
  try {
    await withMockFetch(async (url) => {
      if (url.includes('fuyao.aicubes.cn/api/a-share/prices/historical')) {
        hithinkCalls += 1;
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ code: 0, message: 'success', data: { items: 'wrong-shape' } }),
        } as Response;
      }
      if (url.includes('push2his.eastmoney.com')) {
        return response({
          data: { klines: ['2026-12-02,10,10.2,10.3,9.9,1000,10200'] },
        });
      }
      throw new Error('unexpected URL ' + url);
    }, async () => {
      await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
      await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
    });
    assert.equal(hithinkCalls, 2);
  } finally {
    if (previous === undefined) delete process.env.HITHINK_FINANCE_API_KEY;
    else process.env.HITHINK_FINANCE_API_KEY = previous;
  }
});

test('consecutive Hithink network failures open its circuit while scraped fallback continues', async () => {
  const previous = process.env.HITHINK_FINANCE_API_KEY;
  process.env.HITHINK_FINANCE_API_KEY = 'test-key';
  let hithinkCalls = 0;
  try {
    await withMockFetch(async (url) => {
      if (url.includes('fuyao.aicubes.cn/api/a-share/prices/historical')) {
        hithinkCalls += 1;
        throw new Error('network down');
      }
      if (url.includes('push2his.eastmoney.com')) {
        return response({
          data: { klines: ['2026-12-02,10,10.2,10.3,9.9,1000,10200'] },
        });
      }
      throw new Error('unexpected URL ' + url);
    }, async () => {
      await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
      // One failure is tolerated so the next symbol retries Hithink. The
      // second consecutive failure opens the circuit.
      await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
      assert.equal(hithinkCalls, 2);
      const fallback = await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
      assert.equal(fallback[0]?.close, 10.2);
      // While Hithink is open, the independent EastMoney fallback still runs.
      assert.equal(hithinkCalls, 2);
    });
  } finally {
    if (previous === undefined) delete process.env.HITHINK_FINANCE_API_KEY;
    else process.env.HITHINK_FINANCE_API_KEY = previous;
  }
});

test('the scraped daily source is the fallback when the official call returns nothing', async () => {
  const previous = process.env.HITHINK_FINANCE_API_KEY;
  process.env.HITHINK_FINANCE_API_KEY = 'test-key';
  let sawTencent = false;
  try {
    await withMockFetch(async (url) => {
      if (url.includes('fuyao.aicubes.cn/api/a-share/prices/historical')) {
        // business failure -> hithinkGet returns null -> loader throws
        return { ok: true, status: 200, headers: new Headers(), json: async () => ({ code: 5001, message: 'boom', data: null }) } as Response;
      }
      if (url.includes('push2his.eastmoney.com')) throw new Error('eastmoney offline');
      if (url.includes('ifzq.gtimg.cn')) {
        sawTencent = true;
        return response({
          data: {
            sh600519: {
              day: [['2026-12-02', '10', '10.2', '10.3', '9.9', '1000']],
            },
          },
        });
      }
      throw new Error('unexpected URL ' + url);
    }, async () => {
      const bars = await fetchDailyBars('600519', '2026-12-01', '2026-12-03');
      assert.equal(bars.length, 1);
      assert.equal(bars[0]?.close, 10.2);
    });
    assert.equal(sawTencent, true);
  } finally {
    if (previous === undefined) delete process.env.HITHINK_FINANCE_API_KEY;
    else process.env.HITHINK_FINANCE_API_KEY = previous;
  }
});

test('fullRebuild guard rejects empty and incomplete-quote replays when prior fills exist', () => {
  assert.equal(fullRebuildHasPriorFills([{ id: 's1' }], 1, 0), true);
  assert.equal(fullRebuildHasPriorFills([{ id: 's1' }], 1, 1), false);
  assert.equal(fullRebuildHasPriorFills([{ id: 's1' }], 1, 2), false);
  assert.equal(fullRebuildHasPriorFills([{ id: 's1' }], 1, 1, 1), true);
  assert.equal(fullRebuildHasPriorFills([{ id: 's1' }], 1, 1, 0), false);
  assert.equal(fullRebuildHasPriorFills([{ id: 's1' }], 0, 0, 1), false);
  assert.equal(fullRebuildHasPriorFills([{ id: 's1' }], 0, 0), false);
  assert.equal(fullRebuildHasPriorFills([], 3, 0), false);
});

test('fullRebuild guard rejects a replay containing only rejected orders before deleting any derived rows', async () => {
  const events: string[] = [];
  const tx = {
    paperSignal: {
      findMany: async () => {
        events.push('findMany');
        return [{ id: 'signal-1' }];
      },
      deleteMany: async () => {
        events.push('deleteMany');
      },
    },
    paperOrder: {
      count: async (args: { where: { status?: string; signalId?: { in?: string[] } } }) => {
        events.push('count');
        assert.equal(args.where.status, 'filled');
        assert.deepEqual(args.where.signalId?.in, ['signal-1']);
        return 1;
      },
      deleteMany: async () => {
        events.push('deleteMany');
      },
    },
    paperRejectedSignal: { deleteMany: async () => { events.push('deleteMany'); } },
    paperLot: { deleteMany: async () => { events.push('deleteMany'); } },
    paperTrade: { deleteMany: async () => { events.push('deleteMany'); } },
    paperPosition: { deleteMany: async () => { events.push('deleteMany'); } },
    paperNav: { deleteMany: async () => { events.push('deleteMany'); } },
    paperScore: { deleteMany: async () => { events.push('deleteMany'); } },
  };
  const db = {
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  };

  await assert.rejects(
    () => persistChannel(
      {
        channelId: 'ch-1',
        // A prior rebuild had fills, while this one produced only a rejected
        // order (e.g. rejected_no_quote). Counting orders.length here used to
        // bypass the guard and delete the channel's real paper history.
        orders: [{ status: 'rejected_no_quote' } as never],
        closed: [],
        orphans: [],
        openLots: [],
        nav: [],
        positions: [],
        orphanSellCount: 0,
        scores: [],
      },
      new Date('2026-12-24T00:00:00.000Z'),
      new Date('2026-12-14T16:00:00.000Z'),
      [],
      true,
      undefined,
      db as never,
    ),
    /refusing to overwrite paper history/,
  );
  assert.deepEqual(events, ['findMany', 'count']);
});

test('fullRebuild guard rejects a partial replay when a new fill coexists with rejected_no_quote rows', async () => {
  const events: string[] = [];
  const tx = {
    paperSignal: {
      findMany: async () => {
        events.push('findMany');
        return [{ id: 'signal-1' }];
      },
      deleteMany: async () => {
        events.push('deleteMany');
      },
    },
    paperOrder: {
      count: async () => {
        events.push('count');
        return 12;
      },
      deleteMany: async () => {
        events.push('deleteMany');
      },
    },
    paperRejectedSignal: { deleteMany: async () => { events.push('deleteMany'); } },
    paperLot: { deleteMany: async () => { events.push('deleteMany'); } },
    paperTrade: { deleteMany: async () => { events.push('deleteMany'); } },
    paperPosition: { deleteMany: async () => { events.push('deleteMany'); } },
    paperNav: { deleteMany: async () => { events.push('deleteMany'); } },
    paperScore: { deleteMany: async () => { events.push('deleteMany'); } },
  };
  const db = {
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  };

  await assert.rejects(
    () => persistChannel(
      {
        channelId: 'ch-1',
        // Incident shape: one new order still filled, but historical fills
        // degraded to no-quote rejections because the market source was down.
        orders: [
          { status: 'filled' } as never,
          { status: 'rejected_no_quote' } as never,
          { status: 'rejected_no_quote' } as never,
        ],
        closed: [],
        orphans: [],
        openLots: [],
        nav: [],
        positions: [],
        orphanSellCount: 0,
        scores: [],
      },
      new Date('2026-12-26T00:00:00.000Z'),
      new Date('2026-12-14T16:00:00.000Z'),
      [],
      true,
      undefined,
      db as never,
    ),
    /incomplete quote coverage \(2 rejected_no_quote\) over 12 existing fills/,
  );
  assert.deepEqual(events, ['findMany', 'count']);
});
