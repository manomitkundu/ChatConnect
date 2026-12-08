import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export const ThemeContext = createContext(null);

function loadBool(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function ThemeProvider({ children }) {
  const [dark, setDark] = useState(() => loadBool('dark-setting', false));
  const [soundEnabled, setSoundEnabled] = useState(() => loadBool('sound-setting', true));

  useEffect(() => {
    try {
      localStorage.setItem('dark-setting', JSON.stringify(dark));
    } catch {
      /* storage unavailable */
    }
  }, [dark]);

  useEffect(() => {
    try {
      localStorage.setItem('sound-setting', JSON.stringify(soundEnabled));
    } catch {
      /* storage unavailable */
    }
  }, [soundEnabled]);

  useEffect(() => {
    document.body.classList.toggle('dark', dark);
    document.body.classList.toggle('dark-mode', dark);
  }, [dark]);

  const toggleDark = () => setDark((d) => !d);
  const toggleSound = () => setSoundEnabled((s) => !s);

  const value = useMemo(
    () => ({
      dark,
      soundEnabled,
      toggleDark,
      toggleSound,
      // aliases for existing consumers
      darkMode: dark,
      toggleTheme: toggleDark,
      sound: soundEnabled,
      notificationSound: soundEnabled,
      toggleNotificationSound: toggleSound,
      setDark,
      setSoundEnabled,
    }),
    [dark, soundEnabled],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

export default ThemeProvider;
