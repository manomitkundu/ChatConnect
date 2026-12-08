import { useState } from 'react';
import { initialsFor } from '../../utils/initials.js';

// Profile picture with a guaranteed letters fallback: renders the picture
// while it loads, and the person's initials the moment the image fails
// (Google CDN blips, referrer blocks, deleted file, empty database) — so a
// broken-image glyph can never appear. The caller keeps its layout exactly
// as before because the component returns the bare <img> or the letters
// themselves — never a wrapper element.
export default function PersonAvatar({ src, name, fallback, alt }) {
  const [brokenSrc, setBrokenSrc] = useState(null);
  const display = Boolean(src) && brokenSrc !== src;
  if (display) {
    return (
      <img
        src={src}
        alt={alt !== undefined ? alt : `${name || ''} profile picture`}
        onError={() => setBrokenSrc(src)}
      />
    );
  }
  return fallback ?? initialsFor(name);
}
