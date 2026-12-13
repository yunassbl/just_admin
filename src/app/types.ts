import type { PublicApiClient } from '../api/client';
import type { SessionStore } from '../auth/session';
import type { RuntimeConfig } from '../config/runtime';
import type { DemoOptions } from '../shared/appControls';

export type { DemoOptions, ResetControls } from '../shared/appControls';

export type AppProps = {
  api: PublicApiClient;
  session: SessionStore;
  runtime?: Pick<RuntimeConfig, 'router' | 'routerBasename'>;
  demo?: DemoOptions;
};
