export type UsernamePolicyResult = {
  ok: boolean;
  username: string;
  message?: string;
};

const USERNAME_RE = /^[a-z][a-z0-9_]{5,19}$/;
const USERNAME_POLICY_MESSAGE = "用户名只能包含字母、数字和下划线，必须以字母开头，至少6位";

const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "root",
  "system",
  "sysadmin",
  "owner",
  "founder",
  "official",
  "staff",
  "support",
  "service",
  "help",
  "operator",
  "moderator",
  "webmaster",
  "msgflow",
  "whale",
  "api",
  "auth",
  "login",
  "logout",
  "register",
  "signup",
  "user",
  "users",
  "account",
  "accounts",
  "null",
  "undefined",
  "everyone",
  "all",
  "here",
]);

const BLOCKED_EXACT_USERNAMES = new Set([
  "ccp",
  "cpc",
  "prc",
  "gov",
  "government",
  "president",
  "chairman",
  "dictator",
]);

const BLOCKED_USERNAME_PARTS = [
  "admin_",
  "_admin",
  "root_",
  "_root",
  "system_",
  "_system",
  "official_",
  "_official",
  "guojiazhuxi",
  "zhongguogongchandang",
  "gongchandang",
  "zhongyang",
  "zhengfu",
  "lingdao",
];

const POLITICAL_NAME_PINYIN = [
  "maozedong",
  "liushaoqi",
  "zhouenlai",
  "zhude",
  "dongbiwu",
  "songqingling",
  "dengxiaoping",
  "chenyun",
  "huaguofeng",
  "yejianying",
  "lixiannian",
  "yangshangkun",
  "jiangzemin",
  "hujintao",
  "xijinping",
  "zhaoziyang",
  "huyaobang",
  "lipeng",
  "zhurongji",
  "wenjiabao",
  "likeqiang",
  "liqiang",
  "pengzhen",
  "qiaoshi",
  "wubangguo",
  "zhangdejiang",
  "lizhanshu",
  "zhaoleji",
  "liruihuan",
  "jiaqinglin",
  "yuzhengsheng",
  "wangyang",
  "wanghuning",
  "dingxuexiang",
  "chenduxiu",
  "quqiubai",
  "xiangzhongfa",
  "qinbangxian",
  "zhangwentian",
  "boxilai",
  "zhouyongkang",
  "lingjihua",
];

const SHORT_POLITICAL_NAME_PINYIN = ["bogu", "caiqi", "lixi", "wanli"];

export function normalizeUsername(username: unknown): string {
  return typeof username === "string" ? username.trim().toLowerCase() : "";
}

export function validateUsernamePolicy(username: unknown): UsernamePolicyResult {
  const normalized = normalizeUsername(username);
  const compact = normalized.replace(/_/g, "");
  const blockedParts = [...BLOCKED_USERNAME_PARTS, ...POLITICAL_NAME_PINYIN];
  const tokens = normalized.split("_").filter(Boolean);

  if (!USERNAME_RE.test(normalized)) {
    return {
      ok: false,
      username: normalized,
      message: USERNAME_POLICY_MESSAGE,
    };
  }

  if (
    RESERVED_USERNAMES.has(normalized) ||
    BLOCKED_EXACT_USERNAMES.has(normalized) ||
    blockedParts.some((part) => normalized.includes(part) || compact.includes(part)) ||
    SHORT_POLITICAL_NAME_PINYIN.some(
      (part) =>
        tokens.includes(part) ||
        compact === part ||
        compact.startsWith(part) ||
        compact.endsWith(part),
    )
  ) {
    return {
      ok: false,
      username: normalized,
      message: "该用户名不可注册，请更换一个用户名",
    };
  }

  return { ok: true, username: normalized };
}
