import { useId } from 'react';
import { labels as l } from '../../config/labels';
import type { ResetControls } from '../../shared/appControls';
import {
  PAGE_SIZES,
  usePreferences,
} from '../../shared/preferences/PreferencesProvider';
import { useTheme } from '../../shared/theme/ThemeProvider';
import './settings.css';
import { PageHeading } from '../../shared/ui/PageHeading';
import { DemoResetButton } from '../../shared/ui/DemoResetButton';
import { useNotify } from '../../shared/ui/Toast';

const themes = [
  {
    value: 'system',
    icon: (
      <>
        <rect x="3" y="4" width="18" height="13" rx="2" />
        <path d="M12 17v3m-4 0h8" />
      </>
    ),
  },
  {
    value: 'light',
    icon: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
      </>
    ),
  },
  {
    value: 'dark',
    icon: <path d="M20.8 14a9 9 0 0 1-10.7-10.7A9 9 0 1 0 20.8 14Z" />,
  },
] as const;

const pageSizes = PAGE_SIZES.map((value) => ({
  value,
  label: l.settingsPage.pageSizeOption(value),
}));
const densities = [
  { value: 'standard', label: l.settingsPage.standard },
  { value: 'compact', label: l.settingsPage.compact },
] as const;
const clocks = [
  { value: '12', label: l.settingsPage.hour12 },
  { value: '24', label: l.settingsPage.hour24 },
] as const;

function SelectedMark() {
  return (
    <svg
      className="ja-theme-selected"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m4.5 10 3.5 3.5 7.5-7" />
    </svg>
  );
}

function PreferenceOptions<T extends string>({
  label,
  hint,
  options,
  selected,
  onChange,
}: {
  label: string;
  hint: string;
  options: readonly { label: string; value: T }[];
  selected: T;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <fieldset className="ja-theme-fieldset" aria-describedby={`${id}-hint`}>
      <legend>{label}</legend>
      <div
        className={`ja-theme-options ja-preference-options${
          options.length === 2 ? ' is-pair' : ''
        }`}
      >
        {options.map(({ value, label }) => (
          <label className="ja-theme-option" key={value}>
            <input
              className="ja-sr-only"
              type="radio"
              name={id}
              value={value}
              checked={selected === value}
              onChange={() => onChange(value)}
            />
            <span className="ja-theme-option-body">
              <span>{label}</span>
              <SelectedMark />
            </span>
          </label>
        ))}
      </div>
      <p className="ja-muted ja-theme-storage" id={`${id}-hint`}>
        {hint}
      </p>
    </fieldset>
  );
}

export function SettingsPage({
  reset,
  resetBusy = false,
}: Partial<ResetControls>) {
  const { preference, setPreference } = useTheme();
  const { preferences, setPreference: setDisplayPreference } = usePreferences();
  const notify = useNotify();
  const id = useId();
  const storageHint = `${id}-storage`;
  const reportSave = (persisted: boolean) => {
    notify.replace(
      'settings.save',
      persisted ? 'success' : 'error',
      persisted ? l.settingsPage.saved : l.settingsPage.storageFailed
    );
  };

  const changeDisplayPreference = <K extends keyof typeof preferences>(
    key: K,
    value: (typeof preferences)[K]
  ) => {
    if (preferences[key] !== value)
      reportSave(setDisplayPreference(key, value));
  };

  return (
    <>
      <PageHeading
        title={l.settings}
        eyebrow="PREFERENCES"
        description={l.settingsPage.description}
      />
      <section className="ja-card ja-settings-card">
        <h2>{l.settingsPage.appearance}</h2>
        <fieldset className="ja-theme-fieldset" aria-describedby={storageHint}>
          <legend>{l.settingsPage.theme}</legend>
          <div className="ja-theme-options">
            {themes.map(({ value, icon }) => {
              const { label, description } = l.settingsPage[value];
              const labelId = `${id}-${value}-label`;
              const descriptionId = `${id}-${value}-description`;
              return (
                <label className="ja-theme-option" key={value}>
                  <input
                    className="ja-sr-only"
                    type="radio"
                    name={id}
                    value={value}
                    checked={preference === value}
                    onChange={() => {
                      if (preference !== value)
                        reportSave(setPreference(value));
                    }}
                    aria-labelledby={labelId}
                    aria-describedby={descriptionId}
                  />
                  <span className="ja-theme-option-body">
                    <svg
                      className="ja-theme-icon"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      focusable="false"
                    >
                      {icon}
                    </svg>
                    <SelectedMark />
                    <span className="ja-theme-option-copy">
                      <strong id={labelId}>{label}</strong>
                      <span className="ja-muted" id={descriptionId}>
                        {description}
                      </span>
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="ja-muted ja-theme-storage" id={storageHint}>
            {l.settingsPage.storage}
          </p>
        </fieldset>
      </section>
      <section className="ja-card ja-settings-card">
        <h2>{l.settingsPage.table}</h2>
        <PreferenceOptions
          label={l.settingsPage.pageSize}
          hint={l.settingsPage.pageSizeHint}
          options={pageSizes}
          selected={preferences.pageSize}
          onChange={(value) => changeDisplayPreference('pageSize', value)}
        />
        <PreferenceOptions
          label={l.settingsPage.tableDensity}
          hint={l.settingsPage.tableDensityHint}
          options={densities}
          selected={preferences.tableDensity}
          onChange={(value) => changeDisplayPreference('tableDensity', value)}
        />
      </section>
      <section className="ja-card ja-settings-card">
        <h2>{l.settingsPage.dateTime}</h2>
        <PreferenceOptions
          label={l.settingsPage.timeFormat}
          hint={l.settingsPage.timeFormatHint}
          options={clocks}
          selected={preferences.timeFormat}
          onChange={(value) => changeDisplayPreference('timeFormat', value)}
        />
      </section>
      {reset && (
        <section className="ja-card ja-settings-card ja-demo-settings">
          <div>
            <h2>{l.demoReset.section}</h2>
            <p className="ja-muted">{l.demoReset.description}</p>
          </div>
          <DemoResetButton
            reset={reset}
            busy={resetBusy}
            className="ja-danger"
            onSuccess={() => notify.success(l.demoReset.success)}
          />
        </section>
      )}
    </>
  );
}
