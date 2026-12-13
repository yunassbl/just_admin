import {
  clearDemoStorage,
  isDemoStorageFailure,
  RemovableStorage,
} from '../demo/storage';

interface BootFailureOptions {
  allowDemoRecovery?: boolean;
  storage?: RemovableStorage;
  confirm?: (message: string) => boolean;
  reload?: () => void;
}

export function showBootFailure(
  root: HTMLElement,
  error: unknown,
  options: BootFailureOptions = {}
): void {
  const allowDemoRecovery =
    import.meta.env.VITE_APP_MODE !== 'api' &&
    options.allowDemoRecovery === true;
  const storageFailure = allowDemoRecovery && isDemoStorageFailure(error);
  const reload = options.reload ?? (() => window.location.reload());
  const confirm = options.confirm ?? ((message) => window.confirm(message));

  root.replaceChildren();
  const panel = document.createElement('main');
  panel.setAttribute('role', 'alert');
  panel.style.cssText =
    'max-width:560px;margin:15vh auto;padding:24px;font-family:system-ui,sans-serif;line-height:1.7';
  const title = document.createElement('h1');
  title.textContent = allowDemoRecovery
    ? '데모를 준비하지 못했습니다.'
    : '앱을 시작하지 못했습니다.';
  const message = document.createElement('p');
  message.textContent = storageFailure
    ? '저장 공간이 부족하거나 저장소에 접근하지 못했습니다. 데모 초기화 후에도 실패하면 같은 사이트의 다른 데이터와 저장소 권한을 확인해 주세요.'
    : '페이지를 새로고침해 다시 시도해 주세요.';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '다시 시도';
  retry.onclick = reload;
  panel.append(title, message, retry);

  if (storageFailure) {
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = '데모 초기화 후 다시 시도';
    reset.style.marginLeft = '8px';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.hidden = true;

    reset.onclick = () => {
      if (!confirm('이 데모의 저장 데이터를 초기화하고 다시 시작할까요?'))
        return;
      reset.disabled = true;
      status.hidden = true;
      status.textContent = '';
      try {
        clearDemoStorage(options.storage);
      } catch {
        status.textContent =
          '데모 데이터를 초기화하지 못했습니다. 브라우저의 사이트 저장소 권한을 확인한 후 다시 시도해 주세요.';
        status.hidden = false;
        reset.disabled = false;
        return;
      }
      reload();
    };
    panel.append(reset, status);
  }

  root.append(panel);
}
