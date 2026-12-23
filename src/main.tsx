import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';

declare const __INCLUDE_SOKCHO__: boolean;

const WEB_APP_ROUTE = /^\/(login|onboarding|invite|families|trips|tasks|calendar|settings)(\/|$)/;
const WebApp = React.lazy(() => import('./web/App'));
const SokchoApp = __INCLUDE_SOKCHO__
  ? React.lazy(() =>
      import('./features/sokcho/ui/SokchoApp').then((module) => ({
        default: module.SokchoApp,
      })),
    )
  : null;

const isWebRoute = !__INCLUDE_SOKCHO__ || WEB_APP_ROUTE.test(location.pathname);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={<div style={{ padding: 24, fontFamily: 'sans-serif' }}>불러오는 중...</div>}>
      {isWebRoute || !SokchoApp ? <WebApp /> : <SokchoApp />}
    </Suspense>
  </React.StrictMode>,
);
