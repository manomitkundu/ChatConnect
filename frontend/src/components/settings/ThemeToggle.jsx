import React from 'react';
import './ThemeToggle.css';

export default function ThemeToggle({ checked = false, onChange = () => {} }) {
  return (
    <label className="switch">
      <input
        id="dark-setting"
        type="checkbox"
        checked={!!checked}
        onChange={onChange}
        aria-label="Toggle dark mode"
      />
      <span aria-hidden="true" />
    </label>
  );
}
