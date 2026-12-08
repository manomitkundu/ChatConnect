export const requireAuth = (req, res, next) => {
  if (!req.session?.userId) {
    // Self-diagnosing log for the file viewer: distinguishes "no session"
    // from anything else without logging PII or secrets.
    if (String(req.originalUrl || '').includes('/messages/file/')) {
      const hasCookie = Boolean(req.headers?.cookie);
      console.warn(
        `[auth] file access denied (no session). hasCookie=${hasCookie} url=${req.originalUrl.split('?')[0]}`,
      );
    }
    return res.status(401).json({ error: 'Unauthorized' });
  }
  req.userId = req.session.userId;
  return next();
};

export default requireAuth;
