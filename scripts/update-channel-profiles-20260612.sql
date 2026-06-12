SET client_encoding = 'UTF8';

WITH data(id, icon, description) AS (
  VALUES
    ('cmq9oi7ss00a7pysyhydr5fn7', '🎯', '中线趋势与滚雪球式复利思路内容源，侧重中长期主线、趋势跟踪、仓位纪律和基本面/情绪共振观察。'),
    ('cmqb0ocja00079wil1ro70k0q', '🧬', '科技产业与半导体投研内容源，公众号「傅里叶的猫」相关视角，侧重芯片、AI算力、硬科技产业链和技术路线拆解。'),
    ('cmqb0ptwd00089wilvlr5d7bc', '🔎', '微博财经交易内容源，侧重A股题材情绪、盘中机会、市场节奏和短线复盘观察。'),
    ('cmqb195x7000h9wiltxgozg51', '🔭', '微博财经大V内容源，侧重A股市场观点、行业景气、周期品/资源品和中短线交易情绪观察。'),
    ('cmqb1bx3y000k9wil22nju95s', '🧚', '微博财经大V内容源，侧重盘前计划、题材龙头、弱转强观察和热点板块节奏跟踪。'),
    ('cmqb1ecwz000l9wil0jkwgnr6', '🧘', '公众号「漫漫修仙路」内容源，侧重交易纪律、趋势跟踪、心态管理和市场复盘。'),
    ('cmqb1gm5u000o9wilfiqwnta8', '🧭', '微博大老多 laoduo 内容源，侧重盘中观点、交易策略、热点轮动和阶段性市场判断跟踪。'),
    ('cmqb1jaka000p9wilbqldn57m', '🧑‍🏫', '星星奶爸股市小学生内容源，侧重A股认知框架、学习笔记、题材理解和市场风格复盘。'),
    ('cmqb1m6ar000q9wilklkt4iu6', '🛡️', '微博/社群交易内容源，侧重A股题材挖掘、盘中策略、个股催化和短线节奏观察。'),
    ('cmqb1nnja000t9wilklpw15k4', '📰', '财经自媒体观点源，侧重微博市场观点、个股与板块讨论、情绪热度和风险提示跟踪。')
)
UPDATE "Channel" c
SET icon = data.icon,
    description = data.description,
    "updatedAt" = NOW()
FROM data
WHERE c.id = data.id;

COPY (
  SELECT id, name, icon, description
  FROM "Channel"
  WHERE id IN (
    'cmq9oi7ss00a7pysyhydr5fn7',
    'cmqb0ocja00079wil1ro70k0q',
    'cmqb0ptwd00089wilvlr5d7bc',
    'cmqb195x7000h9wiltxgozg51',
    'cmqb1bx3y000k9wil22nju95s',
    'cmqb1ecwz000l9wil0jkwgnr6',
    'cmqb1gm5u000o9wilfiqwnta8',
    'cmqb1jaka000p9wilbqldn57m',
    'cmqb1m6ar000q9wilklkt4iu6',
    'cmqb1nnja000t9wilklpw15k4'
  )
  ORDER BY name
) TO STDOUT WITH CSV HEADER;
