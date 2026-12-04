import { computed, ref } from 'vue';

/**
 * 本站分享（本地实现，无服务端统计）。
 *
 * - ?sharecode= 只是分享来源的标识：它不是访问凭证、不是权限，
 *   有码无码都能浏览全部内容。不要在任何文案里暗示无码不能看。
 * - 本机分享码：URL 里没有 sharecode 时，为本次分享生成一个本地随机码，
 *   存 localStorage（xy_my_share_code），仅用于拼出可带码分享的链接。
 * - 分享点击次数：只统计本机上用户点「分享」并成功分享/复制的次数，
 *   存 localStorage（xy_share_clicks），展示时必须标注「本机统计」，
 *   禁止把它说成全站分享数。
 */

const CLICKS_KEY = 'xy_share_clicks';
const MY_CODE_KEY = 'xy_my_share_code';

const ls =
  typeof localStorage === 'undefined' ? null : localStorage;

function readClicks(): number {
  const v = Number(ls?.getItem(CLICKS_KEY) ?? 0);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

function randomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const buf = new Uint32Array(10);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
    for (const n of buf) out += chars[n % chars.length];
  } else {
    for (let i = 0; i < 10; i += 1) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return out;
}

/** URL 里带来的分享码（好友分享进入时才有），其余情况为空。 */
const incomingShareCode = ref('');
/** 本机用于生成分享链接的码：有传入码就用传入码，否则用本地随机码。 */
const myShareCode = ref('');
const shareClicks = ref(readClicks());
const toast = ref('');
let toastTimer: ReturnType<typeof setTimeout> | undefined;

function showToast(msg: string) {
  toast.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.value = '';
  }, 2600);
}

function initFromUrl() {
  if (typeof window === 'undefined') return;
  const code = new URLSearchParams(window.location.search).get('sharecode')?.trim() ?? '';
  incomingShareCode.value = code;
  const stored = ls?.getItem(MY_CODE_KEY) ?? '';
  if (code) {
    myShareCode.value = code;
  } else if (stored) {
    myShareCode.value = stored;
  } else {
    myShareCode.value = randomCode();
    ls?.setItem(MY_CODE_KEY, myShareCode.value);
  }
}

initFromUrl();

/** 当前页面带分享码的分享链接。 */
const shareUrl = computed(() => {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.searchParams.set('sharecode', myShareCode.value);
  return url.toString();
});

function countClick() {
  shareClicks.value += 1;
  ls?.setItem(CLICKS_KEY, String(shareClicks.value));
}

async function copyLink(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = shareUrl.value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

/** 点「分享给朋友」：优先系统分享，失败/不支持则复制链接并提示。取消分享不计数。 */
async function share() {
  if (typeof navigator !== 'undefined' && 'share' in navigator) {
    try {
      await navigator.share({
        title: '消费有解',
        text: '消费遇到问题，别让维权无从下手。看看相似经历，找到有效方法。',
        url: shareUrl.value,
      });
      countClick();
      showToast('已分享');
      return;
    } catch (err) {
      // 用户在系统分享面板里点了取消：不计数、不提示、不 fallback。
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }
  if (await copyLink()) {
    countClick();
    showToast('链接已复制');
  } else {
    showToast('复制失败，请手动复制地址栏链接');
  }
}

export function useShare() {
  return { incomingShareCode, myShareCode, shareUrl, shareClicks, toast, share };
}
