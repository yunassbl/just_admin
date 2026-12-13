import { showBootFailure } from './app/bootstrapFailure';
import { getThemeStore } from './shared/theme/themeStore';

getThemeStore();

const root = document.getElementById('root');
if (!root) throw new Error('앱을 표시할 영역이 없습니다.');

import('./app/bootstrap')
  .then(({ startApp }) => startApp(root))
  .catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : 'Unknown error.';
    console.error('Failed to start the app.', reason);
    showBootFailure(root, error, {
      allowDemoRecovery: (import.meta.env.VITE_APP_MODE ?? 'demo') === 'demo',
    });
  });

export {};
