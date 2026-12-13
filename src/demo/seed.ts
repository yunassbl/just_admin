import type {
  Admin,
  AuditLog,
  Category,
  Item,
  ItemNote,
  ItemStatus,
  Plan,
} from '../api/contracts';
import { hashPassword } from './credentials';
import type {
  DemoAttachment,
  DemoCredential,
  DemoPost,
  DemoState,
  DemoUpload,
} from './models';
import { bytesToDataUrl } from '../shared/uploads';
import { POST_STATES } from '../shared/posts';

export const DEMO_PASSWORD = 'Demo1234!';
export const DEMO_ACCOUNTS = [
  { id: 1, email: 'super@example.com', name: '최고관리자 예시', role: 'super' },
  { id: 2, email: 'admin@example.com', name: '관리자 예시', role: 'admin' },
  { id: 3, email: 'manager@example.com', name: '취급자 예시', role: 'manager' },
] as const;

const DAY = 24 * 60 * 60 * 1000;
const ITEM_STATUSES: ItemStatus[] = ['active', 'pending', 'paused', 'closed'];

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

type CredentialDraft = Omit<DemoCredential, 'passwordHash'>;

/** One synchronous data builder is shared by first boot and snapshot recovery. */
function createSeedSkeleton(now: number): {
  state: Omit<DemoState, 'credentials'>;
  credentialDrafts: CredentialDraft[];
} {
  if (!Number.isFinite(now) || Number.isNaN(new Date(now).getTime())) {
    throw new TypeError('유효한 데모 기준 시각이 필요합니다.');
  }
  const random = seededRandom(0x4a555354);
  const iso = (offset: number) => new Date(now + offset).toISOString();
  const padded = (value: number, width = 4) =>
    String(value).padStart(width, '0');
  const admins: Admin[] = [
    ...DEMO_ACCOUNTS.map((account) => ({
      ...account,
      status: 'active' as const,
    })),
    {
      id: 4,
      email: 'change-password@example.com',
      name: '비밀번호 변경 예시',
      role: 'admin',
      status: 'active',
    },
    {
      id: 5,
      email: 'staff@example.com',
      name: '운영 담당 예시',
      role: 'manager',
      status: 'active',
    },
    {
      id: 6,
      email: 'backup-super@example.com',
      name: '추가 최고관리자 예시',
      role: 'super',
      status: 'active',
    },
    {
      id: 7,
      email: 'inactive@example.com',
      name: '사용 안 함 계정 예시',
      role: 'admin',
      status: 'inactive',
    },
    {
      id: 8,
      email: 'deleted@example.com',
      name: '삭제 계정 예시',
      role: 'manager',
      status: 'deleted',
    },
  ].map((admin) => ({
    ...admin,
    role: admin.role as Admin['role'],
    status: admin.status as Admin['status'],
    createdAt: iso(-(180 - admin.id * 7) * DAY),
    lastLoginAt: admin.id <= 6 ? iso(-admin.id * 2 * 60 * 60 * 1000) : null,
    passwordChangedAt: admin.id === 4 ? null : iso(-30 * DAY),
  }));

  const credentialDrafts: CredentialDraft[] = admins.map((admin) => {
    const salt = Array.from({ length: 16 }, () =>
      Math.floor(random() * 256)
        .toString(16)
        .padStart(2, '0')
    ).join('');
    return {
      adminId: admin.id,
      salt,
      mustChangePassword: admin.id === 4,
    };
  });

  const categories: Category[] = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1,
    code: `CAT_${padded(index + 1)}`,
    name: `예시 분류 ${index + 1}`,
    sortOrder: index + 1,
    isActive: index < 6,
    description: `공개 데모를 위해 만든 합성 분류 ${index + 1}입니다.`,
    createdAt: iso(-120 * DAY),
  }));

  const items: Item[] = Array.from({ length: 120 }, (_, index) => {
    const id = index + 1;
    const age = Math.floor(random() * 90) * DAY;
    const limit = (1 + Math.floor(random() * 10)) * 100;
    return {
      id,
      code: `ITEM-${padded(id)}`,
      name: `예시 항목 ${padded(id, 3)}`,
      categoryId: (index % categories.length) + 1,
      status: ITEM_STATUSES[index % ITEM_STATUSES.length],
      ownerName: `담당자 ${padded(id, 3)}`,
      ownerEmail: `owner${padded(id, 3)}@example.com`,
      ownerPhone: `0100000${padded(id)}`,
      amount: (1 + Math.floor(random() * 100)) * 1000,
      usage: Math.floor(random() * limit * 1.4),
      limit,
      startDate: index % 5 === 0 ? null : iso(-age).slice(0, 10),
      memo: index % 3 === 0 ? '실제 고객과 관계없는 공개 데모 항목입니다.' : '',
      createdAt: iso(-age),
      updatedAt: iso(-Math.floor(random() * age)),
    };
  });

  const notes: ItemNote[] = Array.from({ length: 24 }, (_, index) => {
    const id = index + 1;
    const author = admins[index % 2];
    return {
      id,
      itemId: Math.floor(index / 2) + 1,
      content: `예시 메모 ${id}\n공개 데모를 위해 만든 합성 메모입니다.`,
      authorId: author.id,
      authorName: author.name,
      createdAt: iso(-(24 - index) * 60 * 60 * 1000),
      updatedAt: iso(-(24 - index) * 60 * 60 * 1000),
    };
  });

  const plans: Plan[] = Array.from({ length: 6 }, (_, index) => ({
    id: index + 1,
    code: `PLAN-${padded(index + 1)}`,
    name: `예시 요금 ${index + 1}`,
    unitPrice: (index + 1) * 10000,
    unitCost: (index + 1) * 6000,
    updatedAt: iso(-(index + 1) * DAY),
  }));

  const pdfContent = 'BT /F1 12 Tf 20 60 Td (Demo file) Tj ET\n';
  const pdfObjects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 120] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${pdfContent.length} >>\nstream\n${pdfContent}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let seedPdf = '%PDF-1.4\n';
  const pdfOffsets = pdfObjects.map((object, index) => {
    const offset = seedPdf.length;
    seedPdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xrefOffset = seedPdf.length;
  seedPdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    pdfOffsets
      .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
      .join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const attachmentUploads: DemoUpload[] = [
    {
      id: 1,
      name: '예시 이미지.png',
      size: 68,
      mimeType: 'image/png',
      purpose: 'item-attachment',
      ownerId: 1,
      dataUrl:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      createdAt: iso(-DAY),
    },
    {
      id: 2,
      name: '예시 문서.pdf',
      size: seedPdf.length,
      mimeType: 'application/pdf',
      purpose: 'item-attachment',
      ownerId: 2,
      dataUrl: bytesToDataUrl(
        new Uint8Array(Array.from(seedPdf, (value) => value.charCodeAt(0))),
        'application/pdf'
      ),
      createdAt: iso(-DAY + 1000),
    },
  ];
  const attachments: DemoAttachment[] = attachmentUploads.map((upload) => ({
    id: upload.id,
    itemId: 1,
    uploadId: upload.id,
    createdAt: upload.createdAt,
  }));

  const postImage: DemoUpload = {
    id: attachmentUploads.length + 1,
    name: 'Just Admin.png',
    size: 1322,
    mimeType: 'image/png',
    purpose: 'post-image',
    ownerId: 1,
    // A raster copy of public/favicon.svg keeps the example local to the demo.
    dataUrl:
      'data:image/png;base64,' +
      'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAABORJREFU' +
      'eAHtW21oHEUYfmb2csW2qbQIrYJUbWsqbSiYSKnaBsWqYBtBELGt2Kat2P7zh1Dxz4EgQrSi' +
      'P/yVxhYKokEtIlILSoMfpeRaKSa0+ULqR0VrbU0uxru93XHeu95lc3e5mcvupZfJDizZnXl3' +
      '532e95nZ2dy8DOrC7nl+dCO3rC0Q2MCYWCUEW8wYoupbZ85CCKSkb1elb4NgOOU6zufnj9R/' +
      'Iz0Q5bxgUzfG+Nq2l3cJsAPSaOXUdrXbIpEPMYg3ejvb3wdibilPSxLQsGOkoS5qHQVYc6mb' +
      'Zl+diNspZ0f/0UX9hb4XEbBmZ+JxcN4lGxYWGs/ma6mGBFz36b7DC497cUwigMAzzj+TBnVe' +
      'I4PObeG6rV4S8gSQ7CPRSNy0yBcGj5SQTqWbc8OBZw1inMa86eAJK2HMzm+xDPaMAta2je2W' +
      'TR2FbJl9Lfb0di44RCwwetWZDbYY3XXMjK3eNdoSYdbJYhPzaxzHaeEWs54wH2pphLS65bS8' +
      'Ld08B2oldk5r+zkAtSREws7pw6Zk6xyoJOxSAbX1VTeTvBP2yEx2WElfPx66SWneuHtcaaMy' +
      'uL4SVJmZ2x4SYG5s9ZCFCtDjyVyrUAHmxlYPWagAPZ7MtQoVYG5s9ZCFCtDjyVyrUAHmxlYP' +
      'WagAPZ7MtQoVYG5s9ZCFCtDjyVyrUAHmxlYPWU0qIGKpnU87cq9HAKUmCahX/yaC/1IBoJeP' +
      'qAoBd93KsK81gmOvzcPypZlNKBV5u3yZ2q2RsWAUENhPYwT6sfuszLHitgkAm5ssdHyRroiA' +
      'dSsm7p/qxt//rgECpgLtdfqZhywcOZGGXQEHWzeoJ4GLfwRDgJpqL5qC84P7o9j/ZB28ES8w' +
      'wbIlHC9u1RfaUxstNNyudqv3p5I7Xwu7V16reyrziC97nDKtE00vbKnD9kfUUd3cxPHqdr09' +
      'mqfPB0OAfmgm8OTPTsSdjALyFWVODjwbxaPNDj466eCHQRd//SPkjlxgST0DjfnW+y082Kgm' +
      'iboY+s3Fz38GMwR8ETB8SaD7nIOWdXqO37vKAh1+S1d3BROKojNfQ4Ce/e4nNoTcrD9T5cqI' +
      'wKff6g09HZ98EzDwq8AHXwfnkMrpdz62MZ5UWem3y01S8L2mav/QxrnhYCalcq5/ddYJNPqE' +
      'nbbJXS3XqU5bWgrgpfeSGL5UPRLotfdKh+9YTYJD2Gmb3OCk2mleXL4GPPd6Ej39wQ+H7/sc' +
      '7H0rGaj0CSZh55RgNE3MRbeNyk1be99MgYbE2Lj/iXE8KXCwy8a+t1NI+N8QVuQvYaeMsE2W' +
      'ZXUXt/qrueVmYNvDEbQ+EMHSxZV9EF1LCBz7Lo3Dx9O4MuLPj3J302Zp8oytaft3QJ6sLGc8' +
      '3TYuH9zUwDOLncY7Oe6QX4eLFjDUzwcs+Q6iz1paFP1yWeDCRRenL7g4M+CC5pVqFqnPob7O' +
      '+XfTQkhQalm1EiZc2VOPBEVHLZUsZojMOiCbVyfiteRgdX0R8Szm/D9EYi7l1clgJarb8Y1/' +
      'OmEkrLlEyvxKMJNFJfPqpIv2jXezah7YlDuYyxijXvIE0AXl01FenYlKIEyFOYNFBORIoLw6' +
      'OTcaNCeIOGHyJkwSViqTFJCtAkgicpJYL0nYI5kbytXPtr9Z3yk9rn29V/ZeHDorFMos25RJ' +
      'rjIwff5/M6+gpiVO6ggAAAAASUVORK5CYII=',
    createdAt: iso(-20 * DAY - 1000),
  };
  const uploads = [...attachmentUploads, postImage];

  const posts: DemoPost[] = Array.from({ length: 12 }, (_, index) => {
    const id = index + 1;
    const isImage = id === 10;
    const state = POST_STATES[index % POST_STATES.length];
    const startOffset = state === 'scheduled' ? (index + 1) * DAY : -10 * DAY;
    const endOffset = state === 'ended' ? -DAY : (index + 14) * DAY;
    return {
      id,
      title: `공개 데모 안내 ${id}`,
      type: isImage ? 'image' : 'text',
      body: isImage
        ? ''
        : `직접 만든 합성 콘텐츠 ${id}입니다. 자유롭게 수정하며 어드민의 동작을 확인하세요.`,
      imageUploadId: isImage ? postImage.id : null,
      linkUrl: index % 3 === 0 ? 'https://example.com' : null,
      startAt: iso(startOffset),
      endAt: iso(endOffset),
      isActive: state !== 'paused',
      state,
      createdBy: { id: 1, name: admins[0].name },
      createdAt: iso(-20 * DAY),
    };
  });

  const auditLogs: AuditLog[] = Array.from({ length: 200 }, (_, index) => {
    const loginFailed = index % 17 === 0;
    const actor = admins[index % 6];
    const itemMutation = index % 5 === 0;
    const authAction = Math.floor(index / 6) % 3;
    const method = loginFailed
      ? 'POST'
      : itemMutation
      ? 'PATCH'
      : authAction === 2
      ? 'PUT'
      : 'POST';
    const path = loginFailed
      ? '/auth/login'
      : itemMutation
      ? `/items/${(index % 120) + 1}`
      : ['/auth/login', '/auth/logout', '/me/password'][authAction];
    const requiresPasswordChange = credentialDrafts.some(
      (credential) =>
        credential.adminId === actor.id && credential.mustChangePassword
    );
    const errorCode = loginFailed
      ? 'INVALID_CREDENTIALS'
      : method === 'PATCH' && requiresPasswordChange
      ? 'PASSWORD_CHANGE_REQUIRED'
      : method === 'PATCH' && actor.role === 'manager'
      ? 'FORBIDDEN'
      : undefined;
    return {
      id: index + 1,
      actorId: loginFailed ? null : actor.id,
      actorEmail: loginFailed ? 'visitor@example.com' : actor.email,
      actorName: loginFailed ? null : actor.name,
      method,
      path,
      params:
        path === '/auth/login'
          ? JSON.stringify({
              email: loginFailed ? 'visitor@example.com' : actor.email,
            })
          : method === 'PATCH'
          ? JSON.stringify({ status: 'active' })
          : null,
      statusCode: loginFailed
        ? 401
        : errorCode
        ? 403
        : path === '/auth/logout' || path === '/me/password'
        ? 204
        : 200,
      ...(errorCode ? { errorCode } : {}),
      ip: '127.0.0.1',
      createdAt: iso(-Math.floor(((200 - index) / 200) * (14 * DAY - 60000))),
    };
  });

  return {
    state: {
      version: 1,
      nextItemId: items.length + 1,
      nextNoteId: notes.length + 1,
      nextUploadId: uploads.length + 1,
      nextAttachmentId: attachments.length + 1,
      nextPostId: posts.length + 1,
      nextCategoryId: categories.length + 1,
      nextExportId: 1,
      seededAt: iso(0),
      admins,
      sessions: [],
      items,
      notes,
      uploads,
      attachments,
      categories,
      plans,
      posts,
      auditLogs,
      exports: [],
    },
    credentialDrafts,
  };
}

/** All values are synthetic. The fixed clock makes the complete seed reproducible. */
export async function createSeed(now: number): Promise<DemoState> {
  const { state, credentialDrafts } = createSeedSkeleton(now);
  const credentials = await Promise.all(
    credentialDrafts.map(async (draft) => ({
      ...draft,
      passwordHash: await hashPassword(DEMO_PASSWORD, draft.salt),
    }))
  );
  return { ...state, credentials };
}

/**
 * Reuse only the pristine seed's prepared hashes to keep read/transaction synchronous.
 * Timestamps, flags and data are rebuilt, rather than copied from a modified database.
 */
export function createSeedSnapshot(
  now: number,
  preparedCredentials: readonly DemoCredential[]
): DemoState {
  const { state, credentialDrafts } = createSeedSkeleton(now);
  if (preparedCredentials.length !== credentialDrafts.length) {
    throw new TypeError('준비된 데모 시드 자격 증명을 확인해 주세요.');
  }
  const credentials = credentialDrafts.map((draft) => {
    const prepared = preparedCredentials.find(
      (credential) => credential.adminId === draft.adminId
    );
    if (
      !prepared ||
      prepared.salt !== draft.salt ||
      !/^[a-f0-9]{64}$/.test(prepared.passwordHash)
    ) {
      throw new TypeError('준비된 데모 시드 자격 증명을 확인해 주세요.');
    }
    return { ...draft, passwordHash: prepared.passwordHash };
  });
  return { ...state, credentials };
}
