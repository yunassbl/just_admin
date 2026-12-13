import type { ReactNode, Ref } from 'react';

export function PageHeading({
  title,
  visibleTitle,
  eyebrow,
  description,
  actions,
  headingRef,
}: {
  title: string;
  visibleTitle?: string;
  eyebrow?: string;
  description?: string;
  actions?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="ja-page-heading">
      {eyebrow && (
        <p
          className={
            /[가-힣]/.test(eyebrow)
              ? 'ja-eyebrow ja-eyebrow-menu'
              : 'ja-eyebrow'
          }
          aria-hidden={visibleTitle ? true : undefined}
        >
          {eyebrow}
        </p>
      )}
      <div className="ja-heading-row">
        <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
          {visibleTitle ? (
            <>
              <span className="ja-sr-only">{title}</span>
              <span aria-hidden="true">{visibleTitle}</span>
            </>
          ) : (
            title
          )}
        </h1>
        {actions && <div className="ja-heading-actions">{actions}</div>}
      </div>
      {description && <p className="ja-muted">{description}</p>}
    </div>
  );
}
