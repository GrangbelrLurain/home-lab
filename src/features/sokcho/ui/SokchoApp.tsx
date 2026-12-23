import React, { useCallback, useEffect, useState } from 'react';
import '../../../style.css';
import { LandingPage } from './components/LandingPage';
import { DOC_SLUG_RE } from './docData';
import { SokchoDocPage } from './SokchoDocPage';

function parsePath(pathname: string): { kind: 'landing' } | { kind: 'doc'; slug: string } | { kind: 'notfound' } {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return { kind: 'landing' };
  const slug = clean.slice(1);
  if (DOC_SLUG_RE.test(slug)) return { kind: 'doc', slug };
  return { kind: 'notfound' };
}

export const SokchoApp: React.FC = () => {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (path !== window.location.pathname) {
      window.history.pushState(null, '', path);
      setPathname(path);
      window.scrollTo(0, 0);
    }
  }, []);

  const route = parsePath(pathname);

  useEffect(() => {
    if (route.kind !== 'doc') {
      document.title = '공유 문서';
    }
  }, [route.kind]);

  if (route.kind === 'landing') {
    return <LandingPage onNavigate={navigate} />;
  }
  if (route.kind === 'doc') {
    return <SokchoDocPage doc={route.slug} onNavigate={navigate} />;
  }
  return (
    <main>
      <h1>페이지를 찾을 수 없습니다</h1>
      <p className="lead">올바른 공유 문서 경로가 아닙니다.</p>
      <a
        className="living-btn"
        href="/"
        onClick={(e) => {
          e.preventDefault();
          navigate('/');
        }}
      >
        목록으로 돌아가기
      </a>
    </main>
  );
};
