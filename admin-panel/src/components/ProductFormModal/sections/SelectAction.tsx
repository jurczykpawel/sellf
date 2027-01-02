'use client';

/** A list with its button: choosing only marks, since arrows on a closed list change the value on Windows. */
import React, { useState } from 'react';

export function SelectAction({ label, action, actionName, options, onRun, id, className = '', buttonClassName, ...aria }: {
  label: string;
  action: string;
  /** Accessible name of the button, containing its visible text. */
  actionName: string;
  options: { value: string; label: string }[];
  onRun: (value: string) => void;
  id?: string;
  className?: string;
  buttonClassName: string;
  'aria-label': string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const [value, setValue] = useState('');
  const chosen = options.some(option => option.value === value) ? value : '';
  return (
    <div className="flex w-full gap-2 sm:w-auto sm:flex-1">
      <select id={id} value={chosen} onChange={e => setValue(e.target.value)} className={`${className} min-w-0 flex-1`} {...aria}>
        <option value="" disabled>{label}</option>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <button type="button" className={buttonClassName} aria-label={actionName} aria-disabled={!chosen}
        onClick={() => { if (chosen) { setValue(''); onRun(chosen); } }}>
        {action}
      </button>
    </div>
  );
}
