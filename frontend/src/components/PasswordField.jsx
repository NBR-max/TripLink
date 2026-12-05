// components/PasswordField.jsx
// Password input with an accessible show/hide control. Every password box in
// the app uses this so the eye button behaves the same everywhere.

import { useId, useState } from 'react';

export default function PasswordField({
  label,
  action,
  className = '',
  inputClassName = '',
  id,
  ...props
}) {
  const autoId = useId();
  const inputId = id || autoId;
  const [visible, setVisible] = useState(false);

  return (
    <div className={className}>
      {label && (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label htmlFor={inputId} className="text-sm font-medium text-slate-500">{label}</label>
          {action}
        </div>
      )}
      <div className="relative">
        <input
          {...props}
          id={inputId}
          type={visible ? 'text' : 'password'}
          className={`field pr-11 ${inputClassName}`}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          title={visible ? 'Hide password' : 'Show password'}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-[10px] text-slate-500 transition-colors hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
        >
          {visible ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5" aria-hidden="true">
              <path d="M3 3l18 18" strokeLinecap="round" />
              <path d="M10.6 10.7a2 2 0 0 0 2.7 2.7" strokeLinecap="round" />
              <path d="M9.9 5.2A9.7 9.7 0 0 1 12 5c5.5 0 9 7 9 7a16 16 0 0 1-3 3.7M6.2 6.2A16 16 0 0 0 3 12s3.5 7 9 7a9.6 9.6 0 0 0 4-0.9" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5" aria-hidden="true">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
        </button>
      </div>
    </div>
  );
}
