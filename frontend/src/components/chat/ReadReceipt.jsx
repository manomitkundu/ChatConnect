import React from 'react';
import './ReadReceipt.css';

// Tick states: 'single' (sent, receiver offline) -> grey single check;
// 'delivered' (receiver online, chat unopened) -> grey double check;
// 'read' (receiver opened the chat) -> blue double check.
// Legacy 'double' values are treated as delivered (grey), never blue.
export default function ReadReceipt({ status = 'sent' }) {
  const normalized = status === 'Active now' ? 'delivered' : status;
  if (normalized === 'read') {
    return (
      <span className="ticks read" aria-label="Read">
        &#10003;&#10003;
      </span>
    );
  }
  if (normalized === 'delivered') {
    return (
      <span className="ticks delivered" aria-label="Delivered">
        &#10003;&#10003;
      </span>
    );
  }
  return (
    <span className="ticks single" aria-label="Sent">
      &#10003;
    </span>
  );
}
