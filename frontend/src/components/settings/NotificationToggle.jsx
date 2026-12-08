import React from 'react';
import './NotificationToggle.css';

export default function NotificationToggle({
  id,
  label,
  desc,
  checked = false,
  onChange = () => {},
}) {
  return (
    <div className="setting-row">
      <div className="setting-copy">
        <strong>
          <label htmlFor={id}>{label}</label>
        </strong>
        <small>{desc}</small>
      </div>
      <label className="switch">
        <input id={id} type="checkbox" checked={!!checked} onChange={onChange} aria-label={label} />
        <span aria-hidden="true" />
      </label>
    </div>
  );
}
