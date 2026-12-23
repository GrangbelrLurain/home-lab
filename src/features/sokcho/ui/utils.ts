export const LIMITS = {
  rowTime: 20,
  rowText: 500,
  dayDate: 30,
  dayTitle: 60,
  dayTag: 40,
  dayNote: 500,
  itemName: 60,
  itemNote: 100,
  groupSub: 80,
  groupTag: 40,
  maxLinks: 3,
  linkTitle: 20,
  linkUrl: 300,
  maxComment: 1000,
} as const;

export const SOURCE_LABELS: Record<string, string> = {
  web: '웹',
  sync: '볼트',
  seed: '초기',
  revert: '되돌림',
};

export function relTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return '방금';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}일 전`;
  const dt = new Date(t);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function linkError(url: string): string {
  if (!url) return 'URL 필요';
  if (url.length > LIMITS.linkUrl) return `URL은 ${LIMITS.linkUrl}자 이하`;
  if (/[\s\u0000-\u001f\u007f<>"\\`]/.test(url)) return 'URL에 공백·특수문자 불가';
  if (!/^https:\/\//i.test(url)) return 'https:// 로 시작하는 주소만 가능';
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'URL 형식 오류';
  }
  if (u.protocol !== 'https:' || u.username || u.password) {
    return '계정 정보가 든 주소 불가';
  }
  if (!u.hostname.includes('.') || /^[\d.]+$/.test(u.hostname) || u.hostname.startsWith('[')) {
    return '도메인 주소만 가능';
  }
  return '';
}

export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to textarea fallback
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}
