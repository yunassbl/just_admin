export const messages: Record<string, string> = {
  INVALID_CREDENTIALS: '이메일 또는 비밀번호를 확인해 주세요.',
  ACCOUNT_INACTIVE: '사용할 수 없는 계정입니다.',
  UNAUTHORIZED: '다시 로그인해 주세요.',
  TOKEN_EXPIRED: '로그인 시간이 만료되었습니다. 다시 로그인해 주세요.',
  PASSWORD_CHANGE_REQUIRED: '비밀번호를 먼저 변경해 주세요.',
  FORBIDDEN: '이 작업에 대한 권한이 없습니다.',
  NOT_FOUND: '대상을 찾을 수 없습니다.',
  VALIDATION_FAILED: '입력값을 확인해 주세요.',
  SAME_PASSWORD: '현재와 다른 비밀번호를 입력해 주세요.',
  CONFLICT: '다른 탭에서 데이터가 변경되었습니다. 다시 시도해 주세요.',
  EMAIL_TAKEN: '이미 등록된 이메일입니다.',
  SELF_CHANGE_FORBIDDEN: '본인 계정의 역할과 상태는 변경할 수 없습니다.',
  LAST_SUPER_ADMIN:
    '마지막 활성 최고관리자는 역할이나 상태를 변경할 수 없습니다.',
  CATEGORY_IN_USE: '다른 항목에서 사용하는 분류는 삭제할 수 없습니다.',
  POST_IS_LIVE: '게시 중인 게시물은 먼저 중지한 뒤 삭제해 주세요.',
  EXPORT_TOO_LARGE:
    '내보낼 수 있는 최대 10,000건을 초과했습니다. 검색 조건을 좁혀 주세요.',
  EXPORT_NOT_READY: '파일을 준비하고 있습니다. 잠시 후 다시 시도해 주세요.',
  EXPORT_FAILED: '내보내기에 실패했습니다. 다시 요청해 주세요.',
  EXPORT_LIMIT_REACHED:
    '내보내기 보관 한도에 도달했습니다. 1분 정도 후 다시 시도해 주세요. 오래된 작업은 자동으로 정리됩니다.',
  DEMO_STORAGE_FULL: '데모 저장 공간이 가득 찼습니다. 데모 초기화를 해 주세요.',
  FILE_TOO_LARGE: '파일의 허용 크기를 초과했습니다.',
  UNSUPPORTED_FILE_TYPE: '지원하지 않는 파일 형식입니다.',
  fallback: '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.',
};
