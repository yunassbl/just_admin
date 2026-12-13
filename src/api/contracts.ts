/** Public API v1.1 contracts. Demo-only credentials are intentionally separate. */
export type Role = 'super' | 'admin' | 'manager';
export type AdminStatus = 'active' | 'inactive' | 'deleted';

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  status: AdminStatus;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

export type ItemStatus = 'active' | 'pending' | 'paused' | 'closed';
export interface Item {
  id: number;
  code: string;
  name: string;
  categoryId: number;
  status: ItemStatus;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  amount: number;
  usage: number;
  limit: number;
  startDate: string | null;
  memo: string;
  createdAt: string;
  updatedAt: string;
}

/** Fields editable by item forms; identity and usage are server-managed. */
export interface ItemInput {
  name: string;
  categoryId: number;
  status: ItemStatus;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  amount: number;
  limit: number;
  startDate: string | null;
  memo: string;
}

export interface NoteInput {
  content: string;
}

export interface ItemNote {
  id: number;
  itemId: number;
  content: string;
  authorId: number;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ItemAttachment {
  id: number;
  itemId: number;
  uploadId: number;
  name: string;
  size: number;
  mimeType: string;
  url: string;
  createdAt: string;
}

export interface AttachmentInput {
  uploadId: number;
}

export interface Category {
  id: number;
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  description: string;
  createdAt: string;
}

export interface CategoryInput {
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  description: string;
}

export interface Plan {
  id: number;
  code: string;
  name: string;
  unitPrice: number;
  unitCost: number;
  updatedAt: string;
}

export interface PlanInput {
  name: string;
  unitPrice: number;
  unitCost: number;
}

export type PostType = 'text' | 'image';
export type PostState = 'scheduled' | 'live' | 'ended' | 'paused';
export interface PostInput {
  title: string;
  type: PostType;
  body: string;
  imageUploadId: number | null;
  linkUrl: string | null;
  startAt: string;
  endAt: string;
  isActive: boolean;
}
export interface Post {
  id: number;
  title: string;
  type: PostType;
  body: string;
  imageUploadId: number | null;
  imageUrl: string | null;
  linkUrl: string | null;
  startAt: string;
  endAt: string;
  isActive: boolean;
  state: PostState;
  createdBy: { id: number; name: string };
  createdAt: string;
}

export interface Admin {
  id: number;
  email: string;
  name: string;
  role: Role;
  status: AdminStatus;
  createdAt: string;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
}

export interface AdminCreateInput {
  email: string;
  name: string;
  role: Role;
}

export interface AdminUpdateInput {
  name: string;
  role: Role;
  status: AdminStatus;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface AuditLog {
  id: number;
  actorId: number | null;
  actorEmail: string | null;
  actorName: string | null;
  method: HttpMethod;
  path: string;
  /** An allowlisted JSON summary; never a request body, token, or file body. */
  params: string | null;
  statusCode: number;
  /** Machine-readable error identifier, when available for a failed request. */
  errorCode?: string;
  ip: string;
  createdAt: string;
}

export interface ExportJob {
  id: number;
  resource: 'items';
  status: 'PENDING' | 'SUCCESS' | 'FAILURE';
  fileName: string | null;
  createdAt: string;
}

export interface ItemExportFilters {
  q?: string;
  status?: string;
  categoryId?: string;
  createdFrom?: string;
  createdTo?: string;
  amountMin?: string;
  amountMax?: string;
  sort?: string;
  page?: string;
  limit?: string;
}

export interface ExportInput {
  resource: 'items';
  filters: ItemExportFilters;
  reason: string;
}

export type UploadPurpose = 'item-attachment' | 'post-image';
export interface Upload {
  id: number;
  url: string;
  name: string;
  size: number;
  mimeType: string;
  purpose: UploadPurpose;
  ownerId: number;
  createdAt: string;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export interface ListResponse<T, Summary = never> {
  data: T[];
  pagination: Pagination;
  summary?: Summary;
}

export interface DataResponse<T> {
  data: T;
}

export interface ApiError {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

export interface ErrorResponse {
  error: ApiError;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: SessionUser;
}

export interface ItemSummary {
  total: number;
  byStatus: Record<ItemStatus, number>;
}

export interface AdminSummary {
  total: number;
  active: number;
  inactive: number;
}

export interface DashboardData {
  itemCounts: ItemSummary;
  amountTotal: number;
  topUsage: Pick<Item, 'id' | 'name' | 'usage' | 'limit'>[];
  livePosts: number;
  recentLogs?: AuditLog[];
}

export type ItemAnalyticsRange = '30d' | '90d' | '1y';
export type AuditAnalyticsRange = '7d' | '14d' | '30d';

export interface ItemAnalyticsData {
  kpis: {
    created: number;
    active: number;
    amountTotal: number;
    overLimit: number;
  };
  /** Local dates (YYYY-MM-DD) at the start of each bucket. */
  trend: { bucket: string; count: number }[];
  byStatus: { status: ItemStatus; count: number }[];
  /** A null categoryId is the aggregate for remaining categories. */
  byCategory: {
    categoryId: number | null;
    name: string;
    amount: number;
    count: number;
  }[];
  nearLimit: Pick<Item, 'id' | 'code' | 'name' | 'usage' | 'limit'>[];
}

export interface AuditAnalyticsData {
  kpis: {
    total: number;
    success: number;
    failure: number;
    /** Percentage from 0 to 100, or 0 when the period is empty. */
    failureRate: number;
  };
  byDay: { date: string; success: number; failure: number }[];
  byMethod: { method: HttpMethod; count: number }[];
  topPaths: { path: string; count: number }[];
}
