import type {
  Admin,
  AuditLog,
  Category,
  ExportJob,
  Item,
  ItemNote,
  Plan,
  Post,
  Upload,
} from '../api/contracts';
import type { ExportCell } from '../shared/exports';

/** Private to the browser demo; never include these records in an API response. */
export interface DemoCredential {
  adminId: number;
  salt: string;
  passwordHash: string;
  mustChangePassword: boolean;
}

export interface DemoSession {
  accessToken: string;
  refreshToken: string;
  adminId: number;
  accessExpiresAt: number;
  refreshExpiresAt: number;
}

/** File bytes occur only here; public URLs are projected when records are read. */
export interface DemoUpload extends Omit<Upload, 'url'> {
  dataUrl: string;
}

export interface DemoAttachment {
  id: number;
  itemId: number;
  uploadId: number;
  createdAt: string;
}

/** imageUrl is a read projection of imageUploadId, not another stored payload. */
export type DemoPost = Omit<Post, 'imageUrl'>;

/** A pending masked snapshot is replaced by its completed CSV, never duplicated. */
export interface DemoExportJob extends ExportJob {
  ownerId: number;
  /** PENDING: earliest completion time; SUCCESS/FAILURE: terminal transition time.
   * Slot eviction becomes eligible sixty seconds after this timestamp. */
  readyAt: string;
  downloadName: string;
  snapshot: ExportCell[][] | null;
  csv: string | null;
}

export interface DemoState {
  version: 1;
  seededAt: string;
  nextItemId: number;
  nextNoteId: number;
  nextUploadId: number;
  nextAttachmentId: number;
  nextPostId: number;
  nextCategoryId: number;
  nextExportId: number;
  admins: Admin[];
  credentials: DemoCredential[];
  sessions: DemoSession[];
  items: Item[];
  notes: ItemNote[];
  uploads: DemoUpload[];
  attachments: DemoAttachment[];
  categories: Category[];
  plans: Plan[];
  posts: DemoPost[];
  auditLogs: AuditLog[];
  exports: DemoExportJob[];
}
