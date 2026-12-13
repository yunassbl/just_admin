import type { Role } from '../api/contracts';

export interface DemoOptions {
  accounts: readonly { id: number; email: string; role: Role }[];
  password: string;
  resetDatabase: () => Promise<void>;
}

export interface ResetControls {
  reset?: () => Promise<boolean>;
  resetBusy: boolean;
}
